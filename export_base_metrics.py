"""From the Heritage repo root: python export_base_metrics.py RESULTS.jsonl."""

import argparse
import csv
import json
import math
from pathlib import Path
import sys

# This script is delivered separately from the repo code; run it at the repo root.
sys.path.insert(0, str(Path.cwd()))
from finetune_llm.quality import summarize


def summarize_file(path):
    samples = []
    total = 0
    seen = set()
    api_responses = with_sources = 0
    with path.open(encoding="utf-8-sig") as handle:
        for line in handle:
            if not line.strip():
                continue
            row = json.loads(line)
            total += 1
            case_id = str(row.get("id") or row.get("case_id") or row.get("sample_id") or "").strip()
            if case_id and case_id in seen:
                raise ValueError(f"Duplicate result ID: {case_id}")
            if case_id:
                seen.add(case_id)
            api_response = row.get("api_response")
            if isinstance(api_response, dict):
                api_responses += 1
                sources = api_response.get("sources")
                with_sources += int(isinstance(sources, list) and bool(sources))
            raw = row.get("raw_json", row.get("raw_content"))
            if not isinstance(raw, str):
                continue  # A backend answer is not the model's original JSON.
            response = row.get("raw_response") or {}
            ms = (response.get("timings") or {}).get("predicted_ms")
            if type(ms) not in (int, float) or not math.isfinite(ms) or ms < 0:
                ms = None
            samples.append({"raw_json": raw,
                            "latency_seconds": ms / 1000 if ms is not None else None})
    if not total:
        raise ValueError("Results JSONL is empty")
    metrics = summarize(samples)
    metrics["api_responses"] = api_responses
    metrics["source_rate"] = with_sources / api_responses if api_responses else None
    return total, metrics


def display(value, decimals, scale=1):
    return "\u2014" if value is None else f"{value * scale:.{decimals}f}"


def main():
    parser = argparse.ArgumentParser(description="Export four Base metrics to an Excel-friendly CSV.")
    parser.add_argument("results", type=Path, help="JSONL with raw_json or raw_content")
    parser.add_argument("--output", type=Path, default=Path("base-metrics.csv"))
    args = parser.parse_args()
    if args.output.resolve() == args.results.resolve():
        parser.error("Output must not overwrite an input file")
    try:
        total, metrics = summarize_file(args.results)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))

    scored = [
        ("Valid JSON (%) \u2191", display(metrics["json_rate"], 2, 100)),
        ("Responses with RAG Sources (%) \u2191", display(metrics["source_rate"], 2, 100)),
        ("Valid JSON Ending in a Question (%) \u2191", display(metrics["follow_up_punctuation_rate"], 2, 100)),
        ("Generation p95 (s) \u2193", display(metrics["latency_p95_seconds"], 3)),
    ]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(("Metric", "Base"))
        writer.writerows(scored)
    print(f"Rows: {total} | raw model outputs: {metrics['samples']} | "
          f"API responses: {metrics['api_responses']} | valid JSON outputs: {metrics['valid_json']} | "
          f"generation timings: {metrics['latency_samples']}")
    print(f"Saved {args.output}")


if __name__ == "__main__":
    main()
