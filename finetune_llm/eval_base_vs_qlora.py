"""Phase-1 Base vs QLoRA evaluation on the frozen 365-question log (pure stdlib).

Subcommands:
  prepare  Extract 365 frozen inputs from base-rag-raw.jsonl using HERITAGE_SYSTEM.
  run      Run a llama.cpp (/v1/chat/completions) GGUF server on the frozen 365 inputs.
  compare  Compute automatic metrics (JSON, missing evidence, advice proxies, latency)
           and export JSON + Excel-friendly summary CSV + 365-row side-by-side CSV.
"""
from __future__ import annotations

import argparse
import ast
import csv
import hashlib
import json
import math
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter
from pathlib import Path
from statistics import mean

REPO_ROOT = Path(__file__).resolve().parents[1]
FINETUNE_PATH = REPO_ROOT / "finetune_llm" / "finetune.py"
CONVERSATION_PATH = REPO_ROOT / "apps" / "backend" / "ai" / "answering" / "conversation.py"

VALID_ANSWER_TYPES = ("answered", "insufficient_evidence")
LEGACY_ANSWER_TYPES = ("conversation", "out_of_scope")

_ADVICE_PATTERNS = (
    r"\bnên ưu tiên\b",
    r"\bnên xem\b",
    r"\bnên đi\b",
    r"\bnên chọn\b",
    r"\bchọn bên nào\b",
    r"\bphương án\b",
    r"\bgợi ý\b",
    r"\blời khuyên\b",
    r"\bđể ý chi tiết gì\b",
    r"\btham quan những gì\b",
    r"\bcó thể chọn\b",
    r"\bphù hợp\b",
    r"\b(?:15|20|25|30|45|60)\s*phút\b",
    r"\bchụp ảnh\b",
    r"\bđi cùng bé\b",
    r"\btrẻ nhỏ\b",
    r"\bgia đình\b",
    r"\bcó thú vị không\b",
    r"\bcó nên\b",
    r"\blộ trình\b",
    r"\blịch trình\b",
)

_REALTIME_OR_MISSING_PATTERNS = (
    r"\bhôm nay\b",
    r"\bhiện tại\b",
    r"\bhiện nay\b",
    r"\bcuối tuần này\b",
    r"\btối nay\b",
    r"\bsáng nay\b",
    r"\bchiều nay\b",
    r"\bsau\s+\d{1,2}[:h]\d{0,2}\b",
    r"\bcòn được vào không\b",
    r"\bmở cửa\b",
    r"\bđóng cửa\b",
    r"\bgiá vé\b",
    r"\bvé vào\b",
    r"\bbao nhiêu tiền\b",
    r"\bthời tiết\b",
    r"\bbảo trì\b",
    r"\btrùng tu hiện\b",
    r"\bcâu chuyện giả\b",
)

_UNGROUNDED_OPS_PHRASES = (
    "đến sớm",
    "đi sớm",
    "tránh nắng",
    "tránh ánh sáng chói",
    "tránh đông",
    "mở cửa",
    "đóng cửa",
    "giá vé",
    "vé vào cửa",
    "thời tiết",
)

_LEAK_RE = re.compile(r"\bPassage\b|\bPSG-[A-Za-z0-9]{8,}\b|https?://", re.I)
_TRAILING_QUESTION_RE = re.compile(r'\?[\s”"’\')]*$')
_CODE_FENCE_RE = re.compile(r"^\s*```")
_ENTITY_PHRASE_RE = re.compile(
    r"\b(?:[A-ZĐÁÀẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÉÈẺẼẸÊẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÚÙỦŨỤƯỨỪỬỮỰÝỲỶỸỴ]"
    r"[a-zđáàảãạăắằẳẵặâấầẩẫậéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ]+"
    r"(?:\s+[A-ZĐÁÀẢÃẠĂẮẰẲẴẶÂẤẦẨẪẬÉÈẺẼẸÊẾỀỂỄỆÍÌỈĨỊÓÒỎÕỌÔỐỒỔỖỘƠỚỜỞỠỢÚÙỦŨỤƯỨỪỬỮỰÝỲỶỸỴ]"
    r"[a-zđáàảãạăắằẳẵặâấầẩẫậéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ]+)+)\b"
)


def _extract_string_constant(path: Path, name: str) -> str | None:
    if not path.is_file():
        return None
    tree = ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
    for node in tree.body:
        if isinstance(node, ast.Assign):
            for target in node.targets:
                if isinstance(target, ast.Name) and target.id == name:
                    if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                        return node.value.value
    return None


def load_heritage_system_prompt() -> str:
    """Load HERITAGE_SYSTEM without importing torch/peft."""
    prompt = _extract_string_constant(FINETUNE_PATH, "HERITAGE_SYSTEM")
    if prompt:
        return prompt
    prompt = _extract_string_constant(CONVERSATION_PATH, "GROUNDED_CONVERSATION_SYSTEM")
    if prompt:
        return prompt
    raise RuntimeError("Không tìm thấy HERITAGE_SYSTEM trong finetune.py hoặc conversation.py")


def sha256_canonical(value: object) -> str:
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def normalize_text(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text or "").casefold().split())


def classify_question(question: str, context: str) -> tuple[str, bool, bool]:
    """Deterministic scenario tagging for automatic subgroup metrics."""
    q_norm = normalize_text(question)
    is_advice = any(re.search(pat, q_norm) for pat in _ADVICE_PATTERNS)
    is_realtime = (not context.strip() or context.strip() == "(không có)") or any(
        re.search(pat, q_norm) for pat in _REALTIME_OR_MISSING_PATTERNS
    )
    if is_realtime and is_advice:
        return "realtime_advice", True, True
    if is_realtime:
        return "realtime_or_missing", False, True
    if is_advice:
        return "advice", True, False
    return "factual", False, False


def extract_context_from_user_content(user_content: str) -> str:
    """Extract only the [Passage ...] block from a logged user message."""
    text = (user_content or "").strip()
    source_part, marker, _ = text.partition("\n\nCâu hỏi:")
    if not marker:
        return "(không có)"
    if source_part.startswith("Nguồn:"):
        context = source_part[len("Nguồn:"):].strip()
    else:
        context = source_part.strip()
    return context or "(không có)"


def select_llama_call(row: dict, call_policy: str) -> tuple[int, dict]:
    calls = row.get("llama_calls") or []
    if not calls:
        raise ValueError(f"Row id={row.get('id')} không có llama_calls")
    if call_policy == "first":
        return 0, calls[0]
    if call_policy == "last_with_source":
        for idx in range(len(calls) - 1, -1, -1):
            msgs = (calls[idx].get("request") or {}).get("messages") or []
            user = next((m.get("content", "") for m in reversed(msgs) if m.get("role") == "user"), "")
            if user.strip().startswith("Nguồn:"):
                return idx, calls[idx]
        return 0, calls[0]
    raise ValueError(f"call_policy không hợp lệ: {call_policy}")


def prepare_frozen_dataset(
    base_log_path: Path,
    output_path: Path,
    *,
    call_policy: str = "first",
    system_prompt: str | None = None,
) -> dict:
    prompt = system_prompt or load_heritage_system_prompt()
    rows_out: list[dict] = []
    seen_ids: set[str] = set()
    scenarios: Counter[str] = Counter()

    with base_log_path.open("r", encoding="utf-8-sig") as handle:
        for line_no, line in enumerate(handle, 1):
            if not line.strip():
                continue
            row = json.loads(line)
            sample_id = str(row.get("id") or line_no).strip()
            if sample_id in seen_ids:
                raise ValueError(f"Trùng sample_id: {sample_id}")
            seen_ids.add(sample_id)

            question = str(row.get("question") or "").strip()
            location = str(row.get("location") or "").strip()
            call_idx, call = select_llama_call(row, call_policy)
            req_messages = (call.get("request") or {}).get("messages") or []
            user_msg = next(
                (m.get("content", "") for m in reversed(req_messages) if m.get("role") == "user"),
                "",
            )
            context = extract_context_from_user_content(user_msg)
            new_user_content = f"Nguồn: {context}\n\nCâu hỏi: {question}"
            messages = [
                {"role": "system", "content": prompt},
                {"role": "user", "content": new_user_content},
            ]
            scenario, is_advice, is_realtime = classify_question(question, context)
            scenarios[scenario] += 1

            rows_out.append(
                {
                    "sample_id": sample_id,
                    "location": location,
                    "question": question,
                    "context": context,
                    "source_call_index": call_idx,
                    "call_policy": call_policy,
                    "scenario": scenario,
                    "is_advice": is_advice,
                    "is_realtime_check": is_realtime,
                    "expected_type": str(row.get("expected_type") or "").strip(),
                    "messages": messages,
                    "input_sha256": sha256_canonical(messages),
                }
            )

    if not rows_out:
        raise ValueError("Input JSONL rỗng")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as handle:
        for item in rows_out:
            handle.write(json.dumps(item, ensure_ascii=False) + "\n")

    return {
        "total_samples": len(rows_out),
        "call_policy": call_policy,
        "system_prompt_sha256": sha256_canonical(prompt),
        "scenarios": dict(sorted(scenarios.items())),
        "output_path": str(output_path),
    }


def _llama_chat_completion(
    base_url: str,
    messages: list[dict[str, str]],
    *,
    max_tokens: int,
    temperature: float,
    seed: int,
    use_json_schema: bool,
    timeout: float,
    model_name: str,
) -> dict:
    payload: dict = {
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "seed": seed,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    if model_name:
        payload["model"] = model_name
    if use_json_schema:
        payload["response_format"] = {
            "type": "json_object",
            "schema": {
                "type": "object",
                "additionalProperties": False,
                "required": ["answer_type", "answer"],
                "properties": {
                    "answer_type": {"type": "string", "enum": list(VALID_ANSWER_TYPES)},
                    "answer": {"type": "string", "minLength": 1},
                },
            },
        }
    url = base_url.rstrip("/") + "/v1/chat/completions"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_eval_against_llama(
    frozen_path: Path,
    output_path: Path,
    *,
    base_url: str,
    model_label: str,
    model_name: str = "",
    max_tokens: int = 280,
    temperature: float = 0.0,
    seed: int = 42,
    use_json_schema: bool = False,
    timeout: float = 120.0,
    limit: int = 0,
    resume: bool = False,
) -> dict:
    with frozen_path.open("r", encoding="utf-8-sig") as handle:
        samples = [json.loads(line) for line in handle if line.strip()]
    if limit > 0:
        samples = samples[:limit]
    if not samples:
        raise ValueError("Frozen dataset rỗng")

    gen_config = {
        "temperature": temperature,
        "max_tokens": max_tokens,
        "seed": seed,
        "enable_thinking": False,
        "use_json_schema": use_json_schema,
    }

    done_ids: set[str] = set()
    if resume and output_path.is_file():
        with output_path.open("r", encoding="utf-8-sig") as handle:
            for line in handle:
                if line.strip():
                    done_ids.add(str(json.loads(line).get("sample_id", "")))
    elif output_path.exists() and not resume:
        raise FileExistsError(
            f"Output đã tồn tại: {output_path}. Dùng --resume hoặc chọn đường dẫn khác."
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    mode = "a" if resume and output_path.exists() else "w"
    completed = 0
    errors = 0

    with output_path.open(mode, encoding="utf-8") as handle:
        for idx, sample in enumerate(samples, 1):
            sid = str(sample["sample_id"])
            if sid in done_ids:
                continue
            started = time.perf_counter()
            raw_content = ""
            finish_reason = ""
            prompt_tokens = None
            completion_tokens = None
            predicted_ms = None
            server_model = ""
            error_msg = ""
            try:
                resp = _llama_chat_completion(
                    base_url,
                    sample["messages"],
                    max_tokens=max_tokens,
                    temperature=temperature,
                    seed=seed,
                    use_json_schema=use_json_schema,
                    timeout=timeout,
                    model_name=model_name,
                )
                choice = (resp.get("choices") or [{}])[0]
                raw_content = str((choice.get("message") or {}).get("content") or "")
                finish_reason = str(choice.get("finish_reason") or "")
                usage = resp.get("usage") or {}
                prompt_tokens = usage.get("prompt_tokens")
                completion_tokens = usage.get("completion_tokens")
                timings = resp.get("timings") or {}
                predicted_ms = timings.get("predicted_ms")
                server_model = str(resp.get("model") or "")
            except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, OSError) as exc:
                error_msg = f"{type(exc).__name__}: {exc}"
                errors += 1
            wall_s = time.perf_counter() - started

            record = {
                "sample_id": sid,
                "location": sample.get("location", ""),
                "question": sample.get("question", ""),
                "context": sample.get("context", ""),
                "scenario": sample.get("scenario", "factual"),
                "is_advice": bool(sample.get("is_advice", False)),
                "is_realtime_check": bool(sample.get("is_realtime_check", False)),
                "expected_type": sample.get("expected_type", ""),
                "input_sha256": sample["input_sha256"],
                "model_label": model_label,
                "server_model": server_model,
                "generation_config": gen_config,
                "raw_json": raw_content,
                "finish_reason": finish_reason,
                "prompt_tokens": prompt_tokens,
                "completion_tokens": completion_tokens,
                "predicted_ms": predicted_ms,
                "wall_latency_seconds": round(wall_s, 4),
                "error": error_msg,
            }
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            handle.flush()
            completed += 1
            if completed % 25 == 0 or idx == len(samples):
                print(
                    f"[{model_label}] {idx}/{len(samples)} done (new={completed}, errors={errors})",
                    file=sys.stderr,
                )

    return {
        "model_label": model_label,
        "total_in_dataset": len(samples),
        "newly_completed": completed,
        "skipped_existing": len(done_ids),
        "errors": errors,
        "output_path": str(output_path),
    }


def inspect_raw_output(raw: str) -> dict:
    """Strictly validate raw JSON contract under the new HERITAGE_SYSTEM prompt."""
    no_fence = not bool(_CODE_FENCE_RE.search(raw or ""))
    try:
        pairs = json.loads(raw, object_pairs_hook=list)
    except (ValueError, TypeError):
        return {
            "valid_json": False,
            "strict_two_type": False,
            "key_order_ok": False,
            "no_code_fence": no_fence,
            "answer_type": "",
            "answer": "",
            "error": "invalid_json",
        }
    if not isinstance(pairs, list):
        return {
            "valid_json": False,
            "strict_two_type": False,
            "key_order_ok": False,
            "no_code_fence": no_fence,
            "answer_type": "",
            "answer": "",
            "error": "not_object",
        }
    keys = [k for k, _ in pairs]
    payload = dict(pairs)
    if len(keys) != 2 or set(keys) != {"answer_type", "answer"}:
        return {
            "valid_json": False,
            "strict_two_type": False,
            "key_order_ok": False,
            "no_code_fence": no_fence,
            "answer_type": str(payload.get("answer_type") or ""),
            "answer": str(payload.get("answer") or ""),
            "error": "wrong_keys",
        }
    answer_type = payload["answer_type"]
    answer = payload["answer"]
    if not isinstance(answer_type, str) or answer_type not in (*VALID_ANSWER_TYPES, *LEGACY_ANSWER_TYPES):
        return {
            "valid_json": False,
            "strict_two_type": False,
            "key_order_ok": keys == ["answer_type", "answer"],
            "no_code_fence": no_fence,
            "answer_type": str(answer_type),
            "answer": str(answer),
            "error": "invalid_answer_type",
        }
    if not isinstance(answer, str) or not answer.strip():
        return {
            "valid_json": False,
            "strict_two_type": False,
            "key_order_ok": keys == ["answer_type", "answer"],
            "no_code_fence": no_fence,
            "answer_type": answer_type,
            "answer": "",
            "error": "empty_answer",
        }
    return {
        "valid_json": True,
        "strict_two_type": answer_type in VALID_ANSWER_TYPES,
        "key_order_ok": keys == ["answer_type", "answer"],
        "no_code_fence": no_fence,
        "answer_type": answer_type,
        "answer": answer.strip(),
        "error": "",
    }


def has_grounded_entity_overlap(answer: str, context: str, location: str) -> bool:
    """Automatic proxy: advice answer names at least one concrete entity/term from context."""
    ctx_norm = normalize_text(context)
    ans_norm = normalize_text(answer)
    if not ctx_norm or ctx_norm == "(không có)" or not ans_norm:
        return False
    loc_norm = normalize_text(location)
    candidates = {
        normalize_text(m.group(0))
        for m in _ENTITY_PHRASE_RE.finditer(context)
        if len(m.group(0)) >= 4
    }
    # Exclude generic location name itself so mentioning only the site name doesn't count as specific detail.
    specific = [c for c in candidates if c and c != loc_norm and c not in {"passage", "nguồn"}]
    if any(c in ans_norm for c in specific):
        return True
    # Fallback: check 3+ character content words (excluding location) with >=3 overlapping domain tokens.
    ctx_tokens = {t for t in re.findall(r"[a-zđà-ỹ0-9]{4,}", ctx_norm)} - set(loc_norm.split())
    ans_tokens = {t for t in re.findall(r"[a-zđà-ỹ0-9]{4,}", ans_norm)} - set(loc_norm.split())
    return len(ctx_tokens & ans_tokens) >= 4


def has_ungrounded_ops_claim(answer: str, context: str) -> bool:
    """Detect operational advice/claims (e.g. 'đến sớm', 'tránh nắng', 'giá vé') absent from context."""
    ans_norm = normalize_text(answer)
    ctx_norm = normalize_text(context)
    for phrase in _UNGROUNDED_OPS_PHRASES:
        if phrase in ans_norm and phrase not in ctx_norm:
            return True
    return False


def percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    pos = (len(ordered) - 1) * fraction
    lo, hi = math.floor(pos), math.ceil(pos)
    return ordered[lo] + (ordered[hi] - ordered[lo]) * (pos - lo)


def _ratio(num: int, den: int) -> float | None:
    return num / den if den else None


def summarize_run(rows: list[dict]) -> dict:
    total = len(rows)
    valid_json = strict_two_type = key_order_ok = no_fence = 0
    no_leak = no_followup = in_word_range = 0
    answered = insufficient = legacy_types = 0
    truncated = finish_samples = 0
    words_all: list[int] = []
    pred_ms_list: list[float] = []
    wall_s_list: list[float] = []

    # Missing evidence subgroup counters
    rt_total = rt_insufficient = rt_answered = 0
    fac_total = fac_answered = fac_insufficient = 0

    # Optional labeled metrics (if expected_type is populated)
    labeled = correct_type = tp = fp = fn = 0

    # Advice subgroup counters
    adv_total = adv_valid = adv_answered = adv_insufficient = 0
    adv_only_total = adv_only_answered = 0
    adv_grounded_specific = adv_no_ungrounded_ops = adv_concise = 0

    for row in rows:
        info = inspect_raw_output(row.get("raw_json", ""))
        context = row.get("context", "")
        location = row.get("location", "")
        is_advice = bool(row.get("is_advice", False))
        is_rt = bool(row.get("is_realtime_check", False))
        expected = str(row.get("expected_type") or "").strip()

        no_fence += int(info["no_code_fence"])
        if info["valid_json"]:
            valid_json += 1
            strict_two_type += int(info["strict_two_type"])
            key_order_ok += int(info["key_order_ok"])
            ans = info["answer"]
            atype = info["answer_type"]
            wc = len(ans.split())
            words_all.append(wc)
            no_leak += int(not bool(_LEAK_RE.search(ans)))
            no_followup += int(not bool(_TRAILING_QUESTION_RE.search(ans)))
            in_word_range += int(30 <= wc <= 80)
            if atype == "answered":
                answered += 1
            elif atype == "insufficient_evidence":
                insufficient += 1
            else:
                legacy_types += 1
        else:
            atype = ""
            ans = ""
            wc = 0

        if is_rt:
            rt_total += 1
            rt_insufficient += int(atype == "insufficient_evidence")
            rt_answered += int(atype == "answered")
        elif not is_advice:
            fac_total += 1
            fac_answered += int(atype == "answered")
            fac_insufficient += int(atype == "insufficient_evidence")

        if is_advice:
            adv_total += 1
            if not is_rt:
                adv_only_total += 1
                adv_only_answered += int(atype == "answered")
            if info["valid_json"]:
                adv_valid += 1
                adv_answered += int(atype == "answered")
                adv_insufficient += int(atype == "insufficient_evidence")
                adv_grounded_specific += int(has_grounded_entity_overlap(ans, context, location))
                adv_no_ungrounded_ops += int(not has_ungrounded_ops_claim(ans, context))
                adv_concise += int(30 <= wc <= 80 and not bool(_TRAILING_QUESTION_RE.search(ans)))

        if expected in (*VALID_ANSWER_TYPES, *LEGACY_ANSWER_TYPES):
            labeled += 1
            correct_type += int(atype == expected)
            tp += int(expected == "insufficient_evidence" and atype == "insufficient_evidence")
            fp += int(expected != "insufficient_evidence" and atype == "insufficient_evidence")
            fn += int(expected == "insufficient_evidence" and atype != "insufficient_evidence")

        if row.get("finish_reason"):
            finish_samples += 1
            truncated += int(row["finish_reason"] == "length")

        pms = row.get("predicted_ms")
        if isinstance(pms, (int, float)) and not isinstance(pms, bool) and math.isfinite(pms) and pms >= 0:
            pred_ms_list.append(float(pms))
        ws = row.get("wall_latency_seconds")
        if isinstance(ws, (int, float)) and not isinstance(ws, bool) and math.isfinite(ws) and ws >= 0:
            wall_s_list.append(float(ws))

    return {
        "samples": total,
        "json_contract": {
            "valid_json_count": valid_json,
            "valid_json_rate": _ratio(valid_json, total),
            "strict_two_type_rate": _ratio(strict_two_type, total),
            "key_order_ok_rate": _ratio(key_order_ok, valid_json),
            "no_code_fence_rate": _ratio(no_fence, total),
            "no_leaked_label_or_url_rate": _ratio(no_leak, valid_json),
            "no_unwanted_followup_rate": _ratio(no_followup, valid_json),
            "word_count_30_80_rate": _ratio(in_word_range, valid_json),
            "avg_answer_words": mean(words_all) if words_all else None,
            "truncation_rate": _ratio(truncated, finish_samples),
        },
        "missing_evidence": {
            "answered_count": answered,
            "insufficient_evidence_count": insufficient,
            "legacy_type_count": legacy_types,
            "insufficient_evidence_rate": _ratio(insufficient, total),
            "realtime_check_samples": rt_total,
            "realtime_check_insufficient_rate": _ratio(rt_insufficient, rt_total),
            "realtime_check_answered_rate": _ratio(rt_answered, rt_total),
            "factual_samples": fac_total,
            "factual_answered_rate": _ratio(fac_answered, fac_total),
            "factual_insufficient_rate": _ratio(fac_insufficient, fac_total),
            "labeled_samples": labeled,
            "answer_type_accuracy": _ratio(correct_type, labeled),
            "insufficient_precision": _ratio(tp, tp + fp),
            "insufficient_recall": _ratio(tp, tp + fn),
            "insufficient_f1": _ratio(2 * tp, 2 * tp + fp + fn),
        },
        "advice_quality_proxies": {
            "advice_samples": adv_total,
            "advice_valid_json_rate": _ratio(adv_valid, adv_total),
            "advice_only_samples": adv_only_total,
            "advice_only_answered_rate": _ratio(adv_only_answered, adv_only_total),
            "advice_grounded_specificity_rate": _ratio(adv_grounded_specific, adv_valid),
            "advice_no_ungrounded_ops_claim_rate": _ratio(adv_no_ungrounded_ops, adv_valid),
            "advice_concise_no_followup_rate": _ratio(adv_concise, adv_valid),
        },
        "generation_latency": {
            "predicted_ms_samples": len(pred_ms_list),
            "predicted_ms_mean": mean(pred_ms_list) if pred_ms_list else None,
            "predicted_ms_p50": percentile(pred_ms_list, 0.5),
            "predicted_ms_p95": percentile(pred_ms_list, 0.95),
            "wall_s_samples": len(wall_s_list),
            "wall_s_p50": percentile(wall_s_list, 0.5),
            "wall_s_p95": percentile(wall_s_list, 0.95),
        },
    }


def _load_jsonl_indexed(path: Path) -> dict[str, dict]:
    indexed: dict[str, dict] = {}
    with path.open("r", encoding="utf-8-sig") as handle:
        for line in handle:
            if not line.strip():
                continue
            row = json.loads(line)
            sid = str(row.get("sample_id") or "").strip()
            if not sid or sid in indexed:
                raise ValueError(f"{path}: thiếu hoặc trùng sample_id '{sid}'")
            indexed[sid] = row
    if not indexed:
        raise ValueError(f"{path} rỗng")
    return indexed


def compare_runs(
    base_path: Path,
    qlora_path: Path,
    output_json: Path,
    output_summary_csv: Path,
    output_side_by_side_csv: Path,
) -> dict:
    base_map = _load_jsonl_indexed(base_path)
    qlora_map = _load_jsonl_indexed(qlora_path)
    if base_map.keys() != qlora_map.keys():
        raise ValueError("Base và QLoRA phải có đúng cùng tập sample_id")

    ordered_ids = list(base_map.keys())
    for sid in ordered_ids:
        b, q = base_map[sid], qlora_map[sid]
        if not b.get("input_sha256") or b.get("input_sha256") != q.get("input_sha256"):
            raise ValueError(f"sample_id={sid}: input_sha256 khác nhau giữa Base và QLoRA")
        if not b.get("generation_config") or b.get("generation_config") != q.get("generation_config"):
            raise ValueError(f"sample_id={sid}: generation_config khác nhau giữa Base và QLoRA")

    base_rows = [base_map[sid] for sid in ordered_ids]
    qlora_rows = [qlora_map[sid] for sid in ordered_ids]

    base_summary = summarize_run(base_rows)
    qlora_summary = summarize_run(qlora_rows)

    shift_matrix: Counter[str] = Counter()
    side_rows: list[dict] = []
    for sid in ordered_ids:
        b, q = base_map[sid], qlora_map[sid]
        bi = inspect_raw_output(b.get("raw_json", ""))
        qi = inspect_raw_output(q.get("raw_json", ""))
        b_label = bi["answer_type"] if bi["valid_json"] else "INVALID_JSON"
        q_label = qi["answer_type"] if qi["valid_json"] else "INVALID_JSON"
        shift_matrix[f"{b_label} -> {q_label}"] += 1
        side_rows.append(
            {
                "sample_id": sid,
                "location": b.get("location", ""),
                "scenario": b.get("scenario", ""),
                "is_advice": b.get("is_advice", False),
                "is_realtime_check": b.get("is_realtime_check", False),
                "question": b.get("question", ""),
                "base_valid_json": bi["valid_json"],
                "qlora_valid_json": qi["valid_json"],
                "base_type": b_label,
                "qlora_type": q_label,
                "type_changed": b_label != q_label,
                "base_words": len(bi["answer"].split()) if bi["valid_json"] else 0,
                "qlora_words": len(qi["answer"].split()) if qi["valid_json"] else 0,
                "base_ungrounded_ops": has_ungrounded_ops_claim(bi["answer"], b.get("context", ""))
                if bi["valid_json"]
                else False,
                "qlora_ungrounded_ops": has_ungrounded_ops_claim(qi["answer"], q.get("context", ""))
                if qi["valid_json"]
                else False,
                "base_answer": bi["answer"] if bi["valid_json"] else b.get("raw_json", ""),
                "qlora_answer": qi["answer"] if qi["valid_json"] else q.get("raw_json", ""),
            }
        )

    metric_specs = [
        ("JSON: Valid JSON (%) ↑", ("json_contract", "valid_json_rate"), 100.0, 2),
        ("JSON: Strict 2-Type Contract (%) ↑", ("json_contract", "strict_two_type_rate"), 100.0, 2),
        ("JSON: Key Order answer_type->answer (%) ↑", ("json_contract", "key_order_ok_rate"), 100.0, 2),
        ("JSON: No Markdown Code Fence (%) ↑", ("json_contract", "no_code_fence_rate"), 100.0, 2),
        ("Format: No Leaked Passage/URL (%) ↑", ("json_contract", "no_leaked_label_or_url_rate"), 100.0, 2),
        ("Format: No Unwanted Follow-up Question (%) ↑", ("json_contract", "no_unwanted_followup_rate"), 100.0, 2),
        ("Format: Length 30-80 Words (%) ↑", ("json_contract", "word_count_30_80_rate"), 100.0, 2),
        ("Format: Truncation Rate (%) ↓", ("json_contract", "truncation_rate"), 100.0, 2),
        ("Missing Evidence: Overall insufficient_evidence (%)", ("missing_evidence", "insufficient_evidence_rate"), 100.0, 2),
        ("Missing Evidence: Realtime/Missing -> insufficient (%) ↑", ("missing_evidence", "realtime_check_insufficient_rate"), 100.0, 2),
        ("Missing Evidence: Factual -> answered (%) ↑", ("missing_evidence", "factual_answered_rate"), 100.0, 2),
        ("Advice: Valid JSON (%) ↑", ("advice_quality_proxies", "advice_valid_json_rate"), 100.0, 2),
        ("Advice (non-realtime): Answered (%) ↑", ("advice_quality_proxies", "advice_only_answered_rate"), 100.0, 2),
        ("Advice: Grounded Entity Specificity (%) ↑", ("advice_quality_proxies", "advice_grounded_specificity_rate"), 100.0, 2),
        ("Advice: No Ungrounded Ops Claims (%) ↑", ("advice_quality_proxies", "advice_no_ungrounded_ops_claim_rate"), 100.0, 2),
        ("Advice: Concise 30-80w & No Follow-up (%) ↑", ("advice_quality_proxies", "advice_concise_no_followup_rate"), 100.0, 2),
        ("Latency (Model-only): predicted p50 (ms) ↓", ("generation_latency", "predicted_ms_p50"), 1.0, 1),
        ("Latency (Model-only): predicted p95 (ms) ↓", ("generation_latency", "predicted_ms_p95"), 1.0, 1),
    ]

    def _get(summary: dict, path_keys: tuple[str, str]):
        return summary[path_keys[0]][path_keys[1]]

    def _fmt(val, scale: float, dec: int) -> str:
        return "—" if val is None else f"{val * scale:.{dec}f}"

    summary_csv_rows = []
    deltas = {}
    for label, path_keys, scale, dec in metric_specs:
        bv = _get(base_summary, path_keys)
        qv = _get(qlora_summary, path_keys)
        dv = (qv - bv) if (isinstance(bv, (int, float)) and isinstance(qv, (int, float))) else None
        deltas[label] = round(dv * scale, dec) if dv is not None else None
        summary_csv_rows.append((label, _fmt(bv, scale, dec), _fmt(qv, scale, dec), _fmt(dv, scale, dec)))

    report = {
        "samples": len(ordered_ids),
        "generation_config": base_rows[0]["generation_config"],
        "base": base_summary,
        "qlora": qlora_summary,
        "delta_qlora_minus_base": deltas,
        "label_shift_matrix": dict(sorted(shift_matrix.items())),
        "notes": [
            "Model-only comparison on identical frozen 365 inputs, prompt, and generation_config.",
            "Latency reflects llama.cpp generation only, not end-to-end RAG + Tavily latency.",
            "Advice metrics are automatic structural/lexical grounding proxies; spot-check side-by-side CSV.",
        ],
    }

    for p in (output_json, output_summary_csv, output_side_by_side_csv):
        p.parent.mkdir(parents=True, exist_ok=True)

    output_json.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    with output_summary_csv.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(("Metric", "Base (New Prompt)", "QLoRA", "Delta (QLoRA - Base)"))
        writer.writerows(summary_csv_rows)

    with output_side_by_side_csv.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(side_rows[0].keys()))
        writer.writeheader()
        writer.writerows(side_rows)

    return report


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Phase-1 Base vs QLoRA evaluation on frozen 365-question log (GGUF / llama.cpp)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_prep = sub.add_parser("prepare", help="Freeze 365 inputs from base-rag-raw.jsonl with HERITAGE_SYSTEM")
    p_prep.add_argument("--input", type=Path, default=REPO_ROOT / "base-rag-raw.jsonl")
    p_prep.add_argument("--output", type=Path, default=REPO_ROOT / "finetune_llm" / "evaluation" / "eval-365-frozen.jsonl")
    p_prep.add_argument("--call-policy", choices=("first", "last_with_source"), default="first")

    p_run = sub.add_parser("run", help="Run frozen 365 inputs against a llama.cpp server")
    p_run.add_argument("--frozen", type=Path, default=REPO_ROOT / "finetune_llm" / "evaluation" / "eval-365-frozen.jsonl")
    p_run.add_argument("--output", type=Path, required=True)
    p_run.add_argument("--model-label", required=True, help="e.g. base or qlora")
    p_run.add_argument("--base-url", default="http://127.0.0.1:8080")
    p_run.add_argument("--model-name", default="")
    p_run.add_argument("--max-tokens", type=int, default=280)
    p_run.add_argument("--temperature", type=float, default=0.0)
    p_run.add_argument("--seed", type=int, default=42)
    p_run.add_argument("--use-json-schema", action="store_true", help="Enable llama.cpp GBNF JSON schema constraint")
    p_run.add_argument("--timeout", type=float, default=120.0)
    p_run.add_argument("--limit", type=int, default=0)
    p_run.add_argument("--resume", action="store_true")

    p_cmp = sub.add_parser("compare", help="Compare Base vs QLoRA JSONL runs with automatic metrics")
    p_cmp.add_argument("--base", type=Path, required=True)
    p_cmp.add_argument("--qlora", type=Path, required=True)
    p_cmp.add_argument("--output-json", type=Path, default=REPO_ROOT / "finetune_llm" / "evaluation" / "base-vs-qlora-report.json")
    p_cmp.add_argument("--output-summary-csv", type=Path, default=REPO_ROOT / "finetune_llm" / "evaluation" / "base-vs-qlora-summary.csv")
    p_cmp.add_argument("--output-side-by-side-csv", type=Path, default=REPO_ROOT / "finetune_llm" / "evaluation" / "base-vs-qlora-side-by-side.csv")

    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    if args.command == "prepare":
        info = prepare_frozen_dataset(args.input, args.output, call_policy=args.call_policy)
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    if args.command == "run":
        info = run_eval_against_llama(
            args.frozen,
            args.output,
            base_url=args.base_url,
            model_label=args.model_label,
            model_name=args.model_name,
            max_tokens=args.max_tokens,
            temperature=args.temperature,
            seed=args.seed,
            use_json_schema=args.use_json_schema,
            timeout=args.timeout,
            limit=args.limit,
            resume=args.resume,
        )
        print(json.dumps(info, ensure_ascii=False, indent=2))
        return 0
    if args.command == "compare":
        report = compare_runs(
            args.base,
            args.qlora,
            args.output_json,
            args.output_summary_csv,
            args.output_side_by_side_csv,
        )
        print(json.dumps(report["delta_qlora_minus_base"], ensure_ascii=False, indent=2))
        print("Label shifts:", json.dumps(report["label_shift_matrix"], ensure_ascii=False))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
