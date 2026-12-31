"""Recompute the paper's comparisons from archived observations using Python 3."""
import json
from collections import Counter, defaultdict
from hashlib import sha256
from itertools import product
from math import isclose, isfinite
from pathlib import Path
from statistics import mean, median

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "results"
PILOT = RESULTS / "preliminary" / "2026-04-05-pilot-d5"
VARIANTS = ("b1-checked", "b2-graphql", "umap")


def check(condition, label):
    if not condition:
        raise ValueError(label)


def report(name):
    data = json.loads((RESULTS / (name + ".json")).read_text())
    check(data.get("status", "passed") == "passed", name)
    return data


def pilot(suite):
    path, = PILOT.with_name(PILOT.name + "-" + suite).glob("*.ndjson")
    return [json.loads(line) for line in path.read_text().splitlines()]


def verify_preliminary():
    for suite, count in [("schema", 6), ("scalar", 3), ("scalar-negative", 6),
                         ("validation", 45), ("baseline", 4)]:
        records = pilot(suite)
        check(len(records) == count and all(r["pass"] for r in records), suite)
    rows = pilot("validation")
    positive = [r for r in rows if r["actualOutcome"] == "conforms"]
    check(len(positive) == 21 and all(r["typeWitnessPass"] for r in positive), "type checks")
    check(sum(r["actualOutcome"] == "rejects" for r in rows) == 24, "rejections")
    check({r["taskId"]: r["glueLoc"] for r in pilot("baseline")} ==
          {"T1": 30, "T2": 24, "T4": 16, "T5": 16}, "mapping LOC")
    print("Preliminary checks passed. Query samples by fixture", dict(Counter(r["datasetId"] for r in rows)))
    runs = pilot("benchmark")
    scenarios = json.loads((PILOT / "snapshot.json").read_text())["benchmark"]["scenarios"]
    check(len(runs) == 8 and len(scenarios) == 4, "preliminary benchmark")
    for s in scenarios:
        group = [r for r in runs if r["scenarioId"] == s["scenarioId"] and r["workloadId"] == s["workloadId"]]
        check(len(group) == 2, s["scenarioId"])
        for field, prefix in [("totalDurationMs", "total"), ("executorOverheadMs", "executor")]:
            values = [r[field] for r in group]
            check(isclose(mean(values), s[prefix + "AvgMs"]) and
                  isclose(max(values), s[prefix + "P95Ms"]), s["scenarioId"])


def verify_contracts():
    for name, count in [("live-contract", 63), ("selection", 30), ("graph-path", 14), ("schema-changes", 92)]:
        rows = report(name)["cases"]
        check(len(rows) == count and all(r.get("passed", r.get("pass")) for r in rows), name)
    faults = report("faults")["cases"]
    check(Counter(r["kind"] for r in faults) == {"invalid": 12, "control": 3, "semantic": 3, "boundary": 1}, "faults")
    for row in faults:
        expected = {"invalid": "reject", "control": "equal", "semantic": "wrong", "boundary": "equal"}[row["kind"]]
        check(row["b1"] == row["b2-graphql"] == expected and
              row["umap"] == ("reject" if row["kind"] == "boundary" else expected), row["id"])
    witness = report("movielens-generated")["generatedWitness"]
    check(witness["typecheck"] == "passed" and len(witness["cases"]) == 3 and
          all(r["passed"] for r in witness["cases"]), "MovieLens generated client")
    graph = report("movielens-graph")["graphWitness"]["cases"]
    check(len(graph) == 4 and all(r["passed"] for r in graph) and
          len({(r["name"], r["oracleHash"]) for r in graph}) == 2, "genre pages")
    print("Validation, schema changes, faults and MovieLens witnesses passed.")


def verify_replay():
    data = report("replay")
    check(len(data["samples"]) == 120, "replay batch count")
    for s in data["summaries"]:
        times = sorted(r["ms"] for r in data["samples"] if r["size"] == s["size"] and r["variant"] == s["variant"])
        check(len(times) == 30 and isclose(median(times), s["medianMs"]), "replay median")
        print(f'Replay {s["size"]:3} {s["variant"]:6} {median(times):.4f} ms/op')


def oracle_hashes(data):
    cases = data["cases"]
    check(len(cases) == 5 and all(c["passed"] and c["expectedHash"] == c["actualHash"] for c in cases), "MovieLens oracle")
    return {c["name"]: c["expectedHash"] for c in cases}


def verify_live(family):
    synthetic = family == "synthetic"
    fields = ("size", "fanout", "seed", "task") if synthetic else ("case",)
    initial = oracle_hashes(report("movielens-initial-oracle"))
    cells = set(product([30, 300], [2, 10], [11, 29], ["overview", "filtered-page", "sql-control"])) if synthetic else {(k,) for k in initial}
    previous = None
    for run in (1, 2):
        name = f"{family}-r{run}"
        data = report(name)
        check(data["rounds"] == 9 and data["warmups"] == 3, name)
        provenance = (data["sourceHashes"], data["environment"]["images"], data["environment"]["versions"])
        check(previous is None or previous == provenance, name + " provenance")
        previous = provenance
        for path, digest in data["sourceHashes"].items():
            if path != "package.json":  # The public root command list is shorter.
                check(sha256((ROOT / path).read_bytes()).hexdigest() == digest, path)
        if not synthetic:
            check(oracle_hashes(data) == initial, name + " oracle")
        groups = defaultdict(list)
        for row in data["samples"]:
            check(isfinite(row["ms"]) and row["ms"] > 0, name + " latency")
            groups[tuple(row[k] for k in fields), row["variant"]].append(row)
        check(set(groups) == set(product(cells, VARIANTS)), name + " cells")
        summaries = {(tuple(s[k] for k in fields), s["variant"]): s for s in data["summaries"]}
        medians = {}
        for key, rows in groups.items():
            check(sorted(r["round"] for r in rows) == list(range(9)), (name, key))
            check(Counter(r["position"] for r in rows) == {0: 3, 1: 3, 2: 3}, (name, key))
            medians[key] = median(r["ms"] for r in rows)
            check(isclose(medians[key], summaries[key]["medianMs"]), (name, key))
        print(f'\n{name} ({len(data["samples"])} requests)   B1 ms  B2-G ms  UMap ms    vs B1  vs B2-G')
        deltas = [[], []]
        for cell in sorted(cells):
            b1, b2, umap = [medians[cell, v] for v in VARIANTS]
            differences = [100 * (umap - b) / b for b in (b1, b2)]
            for column, value in zip(deltas, differences):
                column.append(value)
            if not synthetic or cell[:3] == (300, 10, 29):
                print(f"{cell[-1]:29} {b1:8.3f} {b2:8.3f} {umap:8.3f} {differences[0]:+7.1f}% {differences[1]:+7.1f}%")
        if synthetic:
            for baseline, values in zip(("B1", "B2-G"), deltas):
                print(f"UMap slower than {baseline} in {sum(v > 0 for v in values)}/24 cells, median difference {median(values):+.1f}%")


if __name__ == "__main__":
    verify_preliminary()
    verify_contracts()
    verify_replay()
    verify_live("synthetic")
    verify_live("movielens")
