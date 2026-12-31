# Paper Snapshot: 2026-04-05-pilot-d5

Created: `2026-04-05T08:24:19.381Z`

## Run IDs

- schema validation: `2026-04-05-pilot-d5-schema`
- scalar differential: `2026-04-05-pilot-d5-scalar`
- negative scalar validation: `2026-04-05-pilot-d5-scalar-negative`
- validation: `2026-04-05-pilot-d5-validation`
- benchmark: `2026-04-05-pilot-d5-benchmark`
- baseline: `2026-04-05-pilot-d5-baseline`

## Safety Summary

| Suite | Passed | Total | Pass rate |
| --- | ---: | ---: | ---: |
| Schema validation | 6 | 6 | 100.0% |
| Scalar differential | 3 | 3 | 100.0% |
| Negative scalar validation | 6 | 6 | 100.0% |
| Query validation | 45 | 45 | 100.0% |

Type witness pass rate: `100.0%`

## Benchmark Summary

| Workload | Scenario | Total avg (ms) | Total p95 (ms) | Executor avg (ms) | Executor p95 (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| W2 | users_1000__sessions_3__profileEvery_2 | 5.579 | 5.658 | 1.507 | 1.644 |
| W2 | users_250__sessions_3__profileEvery_2 | 2.824 | 3.146 | 1.042 | 1.560 |
| W6 | persons_1000__posts_3__profileEvery_2 | 3.841 | 4.616 | 1.987 | 2.158 |
| W6 | persons_250__posts_3__profileEvery_2 | 0.729 | 0.802 | 0.565 | 0.633 |

## Baseline Summary

Minimal baseline pass rate: `100.0%`
Average glue LOC: `21.500`

| Baseline | Task | Dataset | Glue LOC | Avg defects |
| --- | --- | --- | ---: | ---: |
| B1 | T1 | D1 | 30.000 | 0.000 |
| B1 | T2 | D1 | 24.000 | 0.000 |
| B1 | T4 | D0 | 16.000 | 0.000 |
| B1 | T5 | D3 | 16.000 | 0.000 |
