"""Offline contract, dataset and result checks; no model or network imports."""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from statistics import mean

ANSWER_TYPES = ("answered", "conversation", "insufficient_evidence", "out_of_scope")


def digest(value: object) -> str:
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def parse_answer(raw: str) -> dict:
    payload = json.loads(raw)
    if not isinstance(payload, dict) or set(payload) != {"answer_type", "answer"}:
        raise ValueError("assistant JSON phải gồm đúng answer_type và answer")
    if payload["answer_type"] not in ANSWER_TYPES:
        raise ValueError("answer_type không hợp lệ")
    if not isinstance(payload["answer"], str) or not payload["answer"].strip():
        raise ValueError("answer phải là chuỗi có nội dung")
    return payload


def has_follow_up(answer: str) -> bool:
    """Punctuation check only; relevance needs content review."""
    return bool(re.search(r'\?[\s”"’\')]*$', answer))


def user_parts(messages: list[dict]) -> tuple[str, str]:
    user = next((m["content"] for m in reversed(messages) if m.get("role") == "user"), "")
    source, marker, question = user.partition("\n\nCâu hỏi: ")
    if not marker:
        return "", user
    source = source.partition("Nguồn: ")[2]
    return source.strip(), question.partition("\n\nYêu cầu trình bày của ứng dụng:")[0].strip()


def passage_texts(context: str) -> list[str]:
    if not context.strip() or context.strip() == "(không có)":
        return []
    blocks = re.split(r"^\[Passage [^\]\n]+\]\s*", context, flags=re.MULTILINE)
    return [" ".join(block.split()).casefold() for block in blocks if block.strip()]


def validate_messages(messages: object, system_prefix: str) -> list[str]:
    if not isinstance(messages, list) or len(messages) < 3:
        return ["messages phải có system, user và assistant"]
    if any(not isinstance(m, dict) or m.get("role") not in {"system", "user", "assistant"}
           or not isinstance(m.get("content"), str) or not m["content"].strip() for m in messages):
        return ["message sai role hoặc content rỗng/không phải chuỗi"]
    issues = []
    if messages[0]["role"] != "system" or not messages[0]["content"].startswith(system_prefix):
        issues.append("system prompt cũ hoặc không khớp prompt hiện tại")
    if len(messages) % 2 != 1 or any(
        m["role"] != ("user" if i % 2 else "assistant") for i, m in enumerate(messages[1:], 1)
    ):
        issues.append("hội thoại phải xen kẽ user/assistant sau system")
    try:
        answer = parse_answer(messages[-1]["content"])
        if not has_follow_up(answer["answer"]):
            issues.append("answer chưa kết thúc bằng câu hỏi tiếp nối")
        if re.search(r"\bPassage\b|https?://", answer["answer"], re.I):
            issues.append("answer lộ nhãn Passage hoặc URL")
    except (ValueError, TypeError):
        issues.append("assistant JSON sai contract")
    return issues


def audit_records(train: list[list[dict]], valid: list[list[dict]], system_prefix: str) -> dict:
    errors = []
    report = {"splits": {}, "errors": errors}
    identities, sources = {}, {}
    for name, records in (("train", train), ("valid", valid)):
        seen, passages, types = set(), set(), Counter()
        if not records:
            errors.append(f"{name}: không có mẫu")
        for index, messages in enumerate(records, 1):
            issues = validate_messages(messages, system_prefix)
            errors.extend(f"{name}:{index}: {issue}" for issue in issues)
            identity = digest(messages[:-1]) if isinstance(messages, list) else digest(messages)
            if identity in seen:
                errors.append(f"{name}:{index}: mẫu trùng")
            seen.add(identity)
            if issues:
                continue
            for turn in messages:
                if turn["role"] == "user":
                    context, _ = user_parts([turn])
                    passages.update(digest(text) for text in passage_texts(context))
            types[parse_answer(messages[-1]["content"])["answer_type"]] += 1
        report["splits"][name] = {"records": len(records), "answer_types": dict(types)}
        identities[name], sources[name] = seen, passages
    shared_records = len(identities["train"] & identities["valid"])
    shared_sources = len(sources["train"] & sources["valid"])
    if shared_records:
        errors.append(f"train/valid: {shared_records} mẫu trùng")
    if shared_sources:
        errors.append(f"train/valid: {shared_sources} đoạn nguồn trùng (kể cả nguồn nhiễu)")
    report.update(shared_records=shared_records, shared_sources=shared_sources)
    return report


def percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    position = (len(ordered) - 1) * fraction
    lo, hi = math.floor(position), math.ceil(position)
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (position - lo)


def summarize(rows: list[dict]) -> dict:
    """Report measurable behavior, never infer factual correctness from word overlap."""
    correct_json = correct_type = labeled = follow_ups = leaked = tp = fp = fn = 0
    latencies, words, truncated = [], [], []
    for row in rows:
        expected = row.get("expected_type", "")
        if expected in ANSWER_TYPES:
            labeled += 1
        try:
            payload = parse_answer(row.get("raw_json", ""))
        except (ValueError, TypeError):
            payload = None
        predicted = payload["answer_type"] if payload else ""
        if payload:
            correct_json += 1
            correct_type += int(expected in ANSWER_TYPES and predicted == expected)
            follow_ups += int(has_follow_up(payload["answer"]))
            leaked += int(bool(re.search(r"\bPassage\b|https?://", payload["answer"], re.I)))
            words.append(len(payload["answer"].split()))
        if expected in ANSWER_TYPES:
            tp += int(expected == predicted == "insufficient_evidence")
            fp += int(expected != "insufficient_evidence" and predicted == "insufficient_evidence")
            fn += int(expected == "insufficient_evidence" and predicted != "insufficient_evidence")
        latency = row.get("latency_seconds")
        if isinstance(latency, (int, float)) and not isinstance(latency, bool) and math.isfinite(latency) and latency >= 0:
            latencies.append(latency)
        if row.get("finish_reason"):
            truncated.append(row["finish_reason"] == "length")
    ratio = lambda n, d: n / d if d else None
    return {
        "samples": len(rows), "valid_json": correct_json, "json_rate": ratio(correct_json, len(rows)),
        "labeled_samples": labeled, "answer_type_accuracy": ratio(correct_type, labeled),
        "follow_up_punctuation_rate": ratio(follow_ups, correct_json),
        "leaked_label_or_url_rate": ratio(leaked, correct_json),
        "insufficient_evidence": {"tp": tp, "fp": fp, "fn": fn,
            "precision": ratio(tp, tp + fp), "recall": ratio(tp, tp + fn),
            "f1": ratio(2 * tp, 2 * tp + fp + fn)},
        "average_answer_words": mean(words) if words else None,
        "latency_samples": len(latencies), "latency_mean_seconds": mean(latencies) if latencies else None,
        "latency_p50_seconds": percentile(latencies, 0.5), "latency_p95_seconds": percentile(latencies, 0.95),
        "finish_reason_samples": len(truncated), "truncation_rate": ratio(sum(truncated), len(truncated)),
    }


def evaluation_report(rows: list[dict]) -> dict:
    groups = sorted({row.get("scenario") or "unclassified" for row in rows})
    return {"automatic": summarize(rows), "by_scenario": {
        group: summarize([r for r in rows if (r.get("scenario") or "unclassified") == group]) for group in groups
    }, "limits": ["Follow-up punctuation does not establish question relevance.",
                   "Automatic metrics do not establish factual support or advice quality."]}


def compare_results(current: list[dict], baseline: list[dict]) -> dict:
    def indexed(rows):
        result = {}
        for row in rows:
            key = row.get("sample_id")
            if not isinstance(key, str) or not key or key in result:
                raise ValueError("So sánh cần sample_id duy nhất cho từng mẫu")
            result[key] = row
        return result
    left, right = indexed(current), indexed(baseline)
    if not left or left.keys() != right.keys():
        raise ValueError("Base và fine-tune phải có cùng tập sample_id, không chỉ các mẫu giao nhau")
    for key in left:
        fields = ("input_sha256", "expected_type", "ground_truth", "scenario", "generation_config")
        if (not left[key].get("input_sha256") or not isinstance(left[key].get("generation_config"), dict)
                or not left[key]["generation_config"]
                or any(left[key].get(f) != right[key].get(f) for f in fields)):
            raise ValueError("Prompt, nhãn, reference hoặc cấu hình sinh giữa hai lượt không khớp")
    current_metrics, base_metrics = summarize(current), summarize(baseline)
    deltas = {key: current_metrics[key] - value for key, value in base_metrics.items()
              if key.endswith(("_rate", "_accuracy", "_seconds"))
              and isinstance(value, (int, float)) and isinstance(current_metrics[key], (int, float))}
    return {"baseline": evaluation_report(baseline), "delta_current_minus_baseline": deltas}
