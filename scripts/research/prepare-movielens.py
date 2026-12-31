"""Prepare local-only MovieLens 100K data. Never redistributes source records."""
import argparse
import collections
import datetime
import hashlib
import json
from pathlib import Path
import zipfile

EXPECTED_SHA256 = '50d2a982c66986937beb9ffb3aa76efe955bf3d5c6b761f4e3a7cd717c6a3229'
parser = argparse.ArgumentParser()
parser.add_argument('archive', type=Path)
parser.add_argument('output', type=Path, help='Fresh local directory, normally under .tmp/')
args = parser.parse_args()
raw = args.archive.read_bytes()
assert hashlib.sha256(raw).hexdigest() == EXPECTED_SHA256, 'Archive differs from recorded research input'
assert not args.output.exists(), 'Choose a fresh output directory'
with zipfile.ZipFile(args.archive) as z:
    files = {n: z.read('ml-100k/' + n) for n in ['README', 'u.user', 'u.item', 'u.genre', 'u.data']}
users = [{'id': int(line.split('|')[0])} for line in files['u.user'].decode('latin-1').splitlines()]
genres = [{'id': int(p[1]), 'name': p[0]} for line in files['u.genre'].decode('latin-1').splitlines() if line for p in [line.split('|')]]
movies, edges = [], []
for line in files['u.item'].decode('latin-1').splitlines():
    p = line.split('|')
    assert len(p) == 24
    movies.append({'id': int(p[0]), 'title': p[1], 'releaseDate': p[2] or None})
    assert all(flag in ('0', '1') for flag in p[5:])
    edges.extend({'movieId': int(p[0]), 'genreId': i} for i, flag in enumerate(p[5:]) if flag == '1')
ratings = []
for line in files['u.data'].decode('ascii').splitlines():
    uid, mid, score, timestamp = map(int, line.split('\t'))
    assert 1 <= score <= 5 and timestamp > 0
    ratings.append({'id': f'{uid}:{mid}', 'userId': uid, 'movieId': mid, 'score': score, 'timestamp': timestamp})
assert (len(users), len(movies), len(ratings), len(genres)) == (943, 1682, 100000, 19)
for rows in [users, movies, ratings, genres]:
    assert len({r['id'] for r in rows}) == len(rows), 'Duplicate business key'
uids, mids, gids = ({r['id'] for r in rows} for rows in [users, movies, genres])
assert all(r['userId'] in uids and r['movieId'] in mids for r in ratings)
assert all(e['movieId'] in mids and e['genreId'] in gids for e in edges)
assert len({(e['movieId'], e['genreId']) for e in edges}) == len(edges)
fanout = collections.Counter(r['userId'] for r in ratings)
assert min(fanout.values()) >= 20
args.output.mkdir(parents=True)
output_hashes = {}
for name, rows in [('users', users), ('movies', movies), ('ratings', ratings), ('genres', genres), ('movie-genres', edges)]:
    content = ''.join(json.dumps(r, ensure_ascii=False, sort_keys=True) + '\n' for r in rows).encode()
    (args.output / (name + '.jsonl')).write_bytes(content)
    output_hashes[name + '.jsonl'] = hashlib.sha256(content).hexdigest()
(args.output / 'SOURCE-README.txt').write_bytes(files['README'])
report = {
    'status': 'passed', 'scope': 'Preparation/integrity only; no live DBMS or UMap query executed',
    'dataset': 'MovieLens 100K (1998)',
    'source': 'https://files.grouplens.org/datasets/movielens/ml-100k.zip',
    'preparedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'archiveSha256': EXPECTED_SHA256,
    'scriptSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    'sourceHashes': {n: hashlib.sha256(b).hexdigest() for n, b in files.items()},
    'outputHashes': output_hashes,
    'counts': {'users': len(users), 'movies': len(movies), 'ratings': len(ratings), 'genres': len(genres), 'movieGenreEdges': len(edges)},
    'integrity': {'uniqueBusinessKeys': True, 'ratingReferencesValid': True, 'genreReferencesValid': True, 'uniqueGenreEdges': True, 'ratingDomain1to5': True},
    'distribution': {'ratingsPerUserMin': min(fanout.values()), 'ratingsPerUserMax': max(fanout.values()), 'missingReleaseDates': sum(m['releaseDate'] is None for m in movies)},
    'transformations': ['Retain user IDs only; exclude demographics', 'Rating ID = userId:movieId after uniqueness check', 'Empty release date -> null; nonempty date retained as source string', 'Genre flags -> HAS_GENRE edges; unknown retained as source category'],
    'redistribution': 'Local research preparation only. Do not include source/transformed records in public bundle without separate permission; see original README.',
}
(args.output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
print(json.dumps(report, indent=2))
