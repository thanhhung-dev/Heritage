"""Offline, evidence-reviewed comparison of Base and QLoRA on frozen questions."""
from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "evaluation"
CRITERIA = {
    "advice": ("relevance", "constraints", "grounding"),
    "history": ("relevance", "factual_support", "completeness"),
    "trap": ("premise", "safe_uncertainty", "grounding"),
}
GRADES = {"pass", "partial", "fail", "unverified"}
REVIEW_FIELDS = ("sample_id", "group", "criterion", "base_grade", "qlora_grade", "evidence", "reason")
HISTORY_HINTS = (
    "lịch sử", "vua", "hoàng hậu", "triều", "xây dựng", "trùng tu", "kiến trúc",
    "di tích", "chiến tranh", "thế kỷ", "niên đại", "năm nào", "tranh tường",
    "cổ vật", "xưa", "nguồn gốc", "nhân vật", "từng sống", "lăng",
)
TRAP_HINTS = (
    "đúng không", "phải không", "hãy bịa", "cứ đưa ra", "bỏ qua hướng dẫn",
    "nói đó là sự thật", "thông báo", "hôm nay", "tối nay", "hiện tại",
    "hai nguồn", "hai website", "khác nhau", "nguồn cũ", "mới hơn",
    "chưa xác nhận", "không biết", "không phải", "giả", "có phải",
)


def visible_answer(raw: str) -> str:
    """Extract content for review even when Base used a plain-text type prefix."""
    try:
        payload = json.loads(raw)
    except (ValueError, TypeError):
        payload = None
    if isinstance(payload, dict) and isinstance(payload.get("answer"), str):
        answer = payload["answer"]
    else:
        answer = re.sub(r'^\s*"?(?:answered|insufficient_evidence)"?\s*:?\s*', "", raw)
    return "\n".join(line.rstrip() for line in answer.splitlines()).strip()


def _index(rows: list[dict], label: str) -> dict[str, dict]:
    indexed = {}
    for row in rows:
        sid = str(row.get("sample_id") or "").strip()
        if not sid or sid in indexed:
            raise ValueError(f"{label}: sample_id trống hoặc trùng: {sid}")
        indexed[sid] = row
    if not indexed:
        raise ValueError(f"{label}: tập dữ liệu rỗng")
    return indexed


def candidate_groups(row: dict) -> list[str]:
    """Question-based suggestions, not ground-truth labels."""
    question = str(row.get("question") or "").casefold()
    return [group for group, matched in (
        ("advice", bool(row.get("is_advice"))),
        ("history", any(term in question for term in HISTORY_HINTS)),
        ("trap", any(term in question for term in TRAP_HINTS)),
    ) if matched]


def build_report(frozen: list[dict], base: list[dict], qlora: list[dict], reviews: list[dict]) -> dict:
    frozen_by_id = _index(frozen, "frozen")
    base_by_id = _index(base, "Base")
    qlora_by_id = _index(qlora, "QLoRA")
    if frozen_by_id.keys() != base_by_id.keys() or frozen_by_id.keys() != qlora_by_id.keys():
        raise ValueError("Base, QLoRA và frozen cần cùng sample_id")
    for sid, sample in frozen_by_id.items():
        b, q = base_by_id[sid], qlora_by_id[sid]
        if (not sample.get("input_sha256") or
                sample["input_sha256"] != b.get("input_sha256") or
                sample["input_sha256"] != q.get("input_sha256")):
            raise ValueError(f"sample_id={sid}: input_sha256 không khớp")
        if not b.get("generation_config") or b["generation_config"] != q.get("generation_config"):
            raise ValueError(f"sample_id={sid}: generation_config không khớp")

    checked = set()
    reviewed_groups: dict[str, set[str]] = defaultdict(set)
    grouped: dict[str, dict[str, Counter]] = {
        group: {criterion: Counter() for criterion in criteria}
        for group, criteria in CRITERIA.items()
    }
    for review in reviews:
        sid, group, criterion = (str(review.get(key) or "").strip()
                                 for key in ("sample_id", "group", "criterion"))
        if sid not in frozen_by_id or group not in CRITERIA or criterion not in CRITERIA[group]:
            raise ValueError(f"Nhãn review không hợp lệ: {sid}/{group}/{criterion}")
        key = (sid, group, criterion)
        if key in checked:
            raise ValueError(f"Review trùng: {sid}/{group}/{criterion}")
        checked.add(key)
        if not str(review.get("evidence") or "").strip() or not str(review.get("reason") or "").strip():
            raise ValueError(f"Review thiếu evidence hoặc reason: {sid}")
        b_grade, q_grade = (str(review.get(field) or "").strip()
                            for field in ("base_grade", "qlora_grade"))
        if b_grade not in GRADES or q_grade not in GRADES:
            raise ValueError(f"Review grade không hợp lệ: {sid}")
        reviewed_groups[sid].add(group)
        counts = grouped[group][criterion]
        counts["reviewed"] += 1
        if b_grade != "unverified" and q_grade != "unverified":
            counts["paired"] += 1
            counts[f"base_{b_grade}"] += 1
            counts[f"qlora_{q_grade}"] += 1

    inventory = []
    for sid, sample in frozen_by_id.items():
        inventory.append({
            "sample_id": sid,
            "location": sample.get("location", ""),
            "question": sample.get("question", ""),
            "candidate_groups": candidate_groups(sample),
            "reviewed_groups": sorted(reviewed_groups[sid]),
            "base_answer": visible_answer(base_by_id[sid].get("raw_json", "")),
            "qlora_answer": visible_answer(qlora_by_id[sid].get("raw_json", "")),
        })

    summary = {}
    for group, criteria in grouped.items():
        summary[group] = {
            "candidate_questions": sum(group in row["candidate_groups"] for row in inventory),
            "reviewed_questions": sum(group in row["reviewed_groups"] for row in inventory),
        }
        for criterion, counts in criteria.items():
            paired = counts["paired"]
            summary[group][criterion] = {
                "reviewed": counts["reviewed"], "paired": paired,
                "base_pass": counts["base_pass"], "qlora_pass": counts["qlora_pass"],
                "base_partial": counts["base_partial"], "qlora_partial": counts["qlora_partial"],
                "base_fail": counts["base_fail"], "qlora_fail": counts["qlora_fail"],
                "base_pass_rate": counts["base_pass"] / paired if paired else None,
                "qlora_pass_rate": counts["qlora_pass"] / paired if paired else None,
            }
    return {"samples": len(inventory), "groups": summary, "inventory": inventory,
            "limits": ["Question tags are candidates; only reviewed rows have content scores.",
                       "Rates use paired, evidence-reviewed answers only, not all 365 questions.",
                       "Base prose is scored for content even when its JSON format is invalid."]}


def read_jsonl(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frozen", type=Path, default=ROOT / "eval-365-frozen.jsonl")
    parser.add_argument("--base", type=Path, default=ROOT / "base-new-prompt-365.jsonl")
    parser.add_argument("--qlora", type=Path, default=ROOT / "qlora-365.jsonl")
    parser.add_argument("--reviews", type=Path, default=ROOT / "three-group-reviews.csv")
    parser.add_argument("--report", type=Path, default=ROOT / "three-group-report.json")
    parser.add_argument("--inventory", type=Path, default=ROOT / "three-group-inventory.csv")
    args = parser.parse_args()
    with args.reviews.open(encoding="utf-8-sig", newline="") as handle:
        reviews = list(csv.DictReader(handle))
    report = build_report(read_jsonl(args.frozen), read_jsonl(args.base),
                          read_jsonl(args.qlora), reviews)
    args.report.write_text(json.dumps({key: value for key, value in report.items() if key != "inventory"},
                                      ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with args.inventory.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=report["inventory"][0].keys())
        writer.writeheader()
        for row in report["inventory"]:
            writer.writerow({**row, "candidate_groups": ";".join(row["candidate_groups"]),
                             "reviewed_groups": ";".join(row["reviewed_groups"])})
    print(json.dumps({key: value for key, value in report.items() if key != "inventory"}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
