"""Independent source-row oracle; no preparation or UMap imports."""
import json, sys, zipfile, hashlib
from collections import defaultdict
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert hashlib.sha256(open(sys.argv[1], 'rb').read()).hexdigest() == '50d2a982c66986937beb9ffb3aa76efe955bf3d5c6b761f4e3a7cd717c6a3229'
    users = sorted(int(line.split('|')[0]) for line in archive.read('ml-100k/u.user').decode('latin1').splitlines())
    genres = {int(p[1]):p[0] for line in archive.read('ml-100k/u.genre').decode('latin1').splitlines() if line for p in [line.split('|')]}
    movie_genres = {}
    movies = {}
    for line in archive.read('ml-100k/u.item').decode('latin1').splitlines():
        row = line.split('|')
        movie_genres[int(row[0])] = [i for i,flag in enumerate(row[5:]) if flag == '1']
        movies[int(row[0])] = (row[1], row[2] or None)
    ratings = defaultdict(list)
    for line in archive.read('ml-100k/u.data').decode().splitlines():
        user, movie, score, timestamp = map(int, line.split())
        ratings[user].append((movie, score))
null_user = min(user for user in users if any(movies[movie][1] is None for movie, score in ratings[user]))
def history(ids, title):
    return [{'id': user, 'ratings': [{'score': score, 'movie': {**({'title': movies[movie][0]} if title else {}), 'releaseDate': movies[movie][1]}} for movie, score in sorted(ratings[user])]} for user in ids]
cases = [
    {'name': 'history-page-0', 'skip': 0, 'take': 10, 'title': True, 'expected': history(users[:10], True)},
    {'name': 'history-page-20', 'skip': 20, 'take': 10, 'title': True, 'expected': history(users[20:30], True)},
    *[{'name': 'null-presence-' + str(title).lower(), 'userId': null_user, 'title': title, 'expected': history([null_user], title)} for title in (False, True)],
    {'name': 'relation-filtered-page', 'titleFilter': 'Toy Story (1995)', 'scoreFilter': 5, 'skip': 1, 'take': 10,
     'expected': [{'id': user} for user in users if any(score == 5 and movies[movie][0] == 'Toy Story (1995)' for movie, score in ratings[user])][1:11]},
]
if '--graph' in sys.argv:
    cases = [{'name': 'genre-page-' + str(offset), 'skip':offset, 'take':3, 'expected':[{'id':user,'ratings':[{'score':score,'movie':{'genres':[{'name':genres[g]} for g in movie_genres[movie]]}} for movie,score in sorted(ratings[user])]} for user in users[offset:offset+3]]} for offset in [0,20]]
print(json.dumps(cases))
