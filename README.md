# UMap

Research code and experimental results for *UMap: Schema-Guided Object Mapping with Query and Result Typing over Heterogeneous Databases*.

UMap generates TypeScript query and result types from a schema and uses the same schema to assemble results across SQL, MongoDB and Neo4j. The experiments compare UMap with checked native drivers (B1) and an in-process GraphQL implementation using generated operation types and Zod (B2-G).

## Check the reported numbers

Run from the repository root with Python 3. No database, package installation or MovieLens download is needed for this step.

```sh
python3 scripts/verify-results.py
```

The script checks the archived validation outcomes, groups raw timings by workload and implementation, verifies round counts and order balance, and prints the live latency table and replay medians. It compares the two runs separately. The relative difference is 100 × (UMap median − baseline median) / baseline median, calculated before rounding.

| Evidence | Code and inputs | Archived results |
| --- | --- | --- |
| Schema, queries, decimal conversion, static mapping and W2/W6 benchmarks | [Preliminary implementation](preliminary/), [fixtures](preliminary/experiments/tasks/) | [Summary](results/preliminary/2026-04-05-pilot-d5/snapshot.md), [per-sample data and environments](results/preliminary/) |
| Generated selections and live connector contracts | [Runners](scripts/experiments/), [live fixture](experiments/live-contract/fixture.ts) | [30 selection checks](results/selection.json), [63 live checks](results/live-contract.json) |
| Faults, logical rename and migrations | [Fault cases](experiments/comparison/fault-corpus.ts), [path schema](experiments/graph-path/schema.umap), [schema variants](experiments/schema-changes/contract.ts) | [19 faults and controls](results/faults.json), [14 path and rename checks](results/graph-path.json), [92 schema and client outcomes](results/schema-changes.json) |
| Synthetic comparison | [Schema, data generator and oracle](experiments/comparison/workload.ts), [native](experiments/comparison/native-baseline.ts), [GraphQL](experiments/composed/) | [Run 1](results/synthetic-r1.json), [run 2](results/synthetic-r2.json) |
| MovieLens 100K | [Schema](experiments/public-movielens/schema.umap), [oracle](experiments/public-movielens/oracle.py), [GraphQL](experiments/composed/movielens/) | [Run 1](results/movielens-r1.json), [run 2](results/movielens-r2.json), [generated client](results/movielens-generated.json), [genre traversal](results/movielens-graph.json) |
| Per-fetch preparation | [Before and after implementations](replay/) | [120 measured batches](results/replay.json) |

The four timed reports contain individual measurements in `samples` (milliseconds), per-cell statistics in `summaries`, and database versions and image digests in `environment`. Each run used three warmups and nine timed rounds per configuration and implementation. The synthetic runs contain 648 measurements each and the MovieLens runs contain 135 each. Only oracle hashes and pass flags are retained from the [initial MovieLens comparison](results/movielens-initial-oracle.json).

## Run local checks

The recorded live comparisons used Bun 1.4.2 on arm64. Put Bun and bunx on PATH. The generated-client checks request TypeScript 7.0.2. Dependency installation and compiler downloads may require network access. Use a fresh output directory for each run.

```sh
bun install --frozen-lockfile
bun run setup:composed
bun run test
bunx --package typescript@7.0.2 tsc --noEmit
bun scripts/experiments/run-selection-correspondence.ts output/selection
bun run eval:replay output/replay
```

The replay alternates two archived executors on canonical rows in memory. Each timed batch contains ten operations. The report stores milliseconds per operation. The 19 shared fault cases run in [the UMap and B1 tests](tests/comparison-fault-corpus.test.ts) and [the B2-G tests](tests/composed-baseline.test.ts). The historical B2-G column in the fault summary was reconstructed from the passing assertions against the B1 expectations.

## Run the live experiments

Start Docker and run each command sequentially. The runners use disposable databases on random loopback ports and supply their own test credentials. No production database configuration is required. The [comparison environment](experiments/comparison/environment.ts) pins the recorded images for MySQL 8.4.10, MongoDB 7.0.43 and Neo4j 5.26.31. The standalone live-contract suite uses image tags and records the resolved versions. Check the exit code and the status in each report.

```sh
bun scripts/experiments/run-live-contract.ts output/live
bun scripts/experiments/run-graph-path.ts output/path
bun scripts/experiments/run-schema-changes.ts output/schema
bun run eval:synthetic output/synthetic-r1
bun run eval:synthetic output/synthetic-r2
```

### MovieLens 100K

Obtain the [MovieLens 100K dataset](https://grouplens.org/datasets/movielens/100k/) directly from GroupLens and review the [dataset terms and citation instructions](https://files.grouplens.org/datasets/movielens/ml-100k-README.txt). See F. Maxwell Harper and Joseph A. Konstan, [The MovieLens Datasets: History and Context](https://doi.org/10.1145/2827872), 2015.

The repository excludes original and transformed MovieLens records. Keep both under the ignored `.tmp/` directory. The preparation script checks the archive against the SHA-256 of the research input, then checks IDs, references and counts. Run Python with assertions enabled. The independent oracle reads the original ZIP.

```sh
mkdir -p .tmp
curl -fL --retry 2 https://files.grouplens.org/datasets/movielens/ml-100k.zip -o .tmp/ml-100k.zip
python3 scripts/research/prepare-movielens.py .tmp/ml-100k.zip .tmp/prepared
bun run eval:movielens .tmp/prepared .tmp/ml-100k.zip output/ml-r1
bun run eval:movielens .tmp/prepared .tmp/ml-100k.zip output/ml-r2
bun run eval:movielens .tmp/prepared .tmp/ml-100k.zip output/ml-generated --witness-only
bun run eval:movielens .tmp/prepared .tmp/ml-100k.zip output/ml-graph --graph-only
```

The last two commands are untimed. Graph checks compare two original pages and two pages after inserting one duplicate edge in a temporary database. Reports retain query definitions, aggregate counts, hashes and timing measurements. Keep new outputs local until reviewed.

## Reproduce the preliminary evaluation

The April 5 snapshot used Bun 1.3.8 and an earlier implementation. Run it from its own directory. The base cases use seed 0 and the additional seeds are 1 and 7. The 45 archived queries include 21 samples from D1, 21 from D5 and three from the D3 single-source control (T5). D3 uses synthetic website slides. The two measurements per benchmark scenario are preliminary.

```sh
cd preliminary
bun install --frozen-lockfile
bun run eval:paper:snapshot --snapshot-id=rerun --validation-seeds=1,7 --benchmark-scenarios=250,1000 --benchmark-iterations=2 --benchmark-warmup=1
```

Inspect `artifacts/paper-eval/rerun/snapshot.md` under that directory. The compiler for the preliminary type witnesses is pinned here to TypeScript 6.0.3 for repeatability. The historical run did not lock that compiler.

## Provenance

The root implementation and comparison scripts correspond to the October comparison repeats. The shared source files and dependency locks match those runs. The public root package lists only the commands used here, so its hash differs from the original package manifest. Earlier correctness reports retain their historical source hashes. The replay imports were redirected to the two archived versions under `replay/`. Absolute workspace paths were made relative and hostnames removed. Commit IDs in preliminary manifests refer to the original research repository.

The recorded repeats used the same host. Latency depends on the machine and database environment. New runs write to separate directories and leave the archived measurements intact.
