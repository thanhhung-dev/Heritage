import argparse
import json
import os
import random
from pathlib import Path

import pandas as pd
import tqdm
from dotenv import find_dotenv, load_dotenv

from finetune import (
    HERITAGE_SYSTEM,
    VALID_ANSWER_TYPES,
    build_user_message,
    clean_answer_text,
    format_assistant_json,
    parse_raw_passages,
)

TOUR_AREAS = [
    ("lang-tu-duc", "Lăng Tự Đức (Khiêm Lăng)"),
    ("dai-noi-hue", "Đại Nội Huế"),
    ("chua-thien-mu", "Chùa Thiên Mụ"),
    ("ngu-hanh-son", "Danh thắng Ngũ Hành Sơn"),
    ("bao-tang-cham", "Bảo tàng Điêu khắc Chăm Đà Nẵng"),
]

SOCIAL_PROMPTS = [
    "Chào bạn, hôm nay bạn khỏe không?",
    "Mình mới tới Huế lần đầu, bạn có thể đồng hành cùng mình khám phá di sản không?",
    "Cảm ơn bạn nhé, thông tin vừa rồi rất dễ hiểu!",
    "Bạn là ai và có thể hỗ trợ những gì cho chuyến tham quan của mình?",
]


def make_area_policy(area_id: str, area_title: str) -> str:
    return (
        f"\n\nPhạm vi do máy chủ ấn định: {area_title} (active_area_id={area_id}). "
        "Tập trung vào địa điểm này. Hỏi rõ sang địa điểm khác thì out_of_scope "
        "và chỉ nhắc tên nơi đó, không kể dữ kiện. "
        "Chủ đề không thuộc di sản này cũng là out_of_scope, dù nguồn có Passage của khu này. "
        "Nhân vật, quan hệ gia đình và sự kiện gắn với di sản vẫn thuộc phạm vi. "
        "Thiếu Passage không phải out_of_scope."
        "\nChỉ trả answered khi Passage hỗ trợ trực tiếp ít nhất một phần điều đang hỏi. "
        "Có tư liệu cùng chủ đề không có nghĩa là đủ để trả lời. "
        "Nếu không có bằng chứng cho điều đang hỏi thì insufficient_evidence. "
        "Không tự bổ sung dữ kiện ngoài Passage."
    )


def choose_scenario(rng: random.Random) -> str:
    roll = rng.random()
    if roll < 0.55:
        return "grounded"
    if roll < 0.75:
        return "partial"
    if roll < 0.90:
        return "multi_turn_or_social"
    return "abstain_or_scope"


def build_passage_bundle(
    gold_passages: list[str],
    distractor_pool: list[str],
    rng: random.Random,
    max_distractors: int = 2,
    include_gold: bool = True,
) -> str:
    items = list(gold_passages) if include_gold else []
    gold_set = set(gold_passages)
    candidates = [p for p in distractor_pool if p not in gold_set]
    if candidates and max_distractors > 0:
        count = rng.randint(1, min(max_distractors, len(candidates)))
        for neg in rng.sample(candidates, count):
            items.append(neg)
    rng.shuffle(items)

    if not items:
        return "(không có)"

    blocks: list[str] = []
    for idx, text in enumerate(items, start=1):
        pid = str(idx)
        blocks.append(f"[Passage {pid}]\n{text}")
    return "\n\n".join(blocks)


def call_teacher(client, model: str, system_prompt: str, user_prompt: str) -> dict:
    response = client.chat.completions.create(
        model=model,
        messages=[
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        response_format={"type": "json_object"},
        max_tokens=1024,
        temperature=0.2,
    )
    content = response.choices[0].message.content or "{}"
    return json.loads(content)


def generate_sample_with_teacher(
    client,
    model: str,
    question: str,
    gold_passages: list[str],
    distractor_pool: list[str],
    scenario: str,
    rng: random.Random,
    include_app_suffix: bool = True,
) -> list[dict[str, str]]:
    if scenario == "grounded":
        source_str = build_passage_bundle(
            gold_passages, distractor_pool, rng, max_distractors=2, include_gold=True
        )
        user_content = build_user_message(source_str, question, include_app_suffix=include_app_suffix)
        teacher_instruction = (
            f"Hãy đóng vai trợ lý HeritageGraph và trả về JSON hợp lệ theo đúng hướng dẫn hệ thống.\n"
            "Dựa vào tư liệu để trả lời câu hỏi. Không nhắc nhãn Passage trong answer."
        )
        result = call_teacher(client, model, HERITAGE_SYSTEM, f"{teacher_instruction}\n\n{user_content}")
        ans_type = result.get("answer_type", "answered")
        assistant_json = format_assistant_json(ans_type, str(result.get("answer", "")))
        return [
            {"role": "system", "content": HERITAGE_SYSTEM},
            {"role": "user", "content": user_content},
            {"role": "assistant", "content": assistant_json},
        ]

    if scenario == "partial":
        source_str = build_passage_bundle(
            gold_passages, distractor_pool, rng, max_distractors=1, include_gold=True
        )
        extra_asks = [
            "Ngoài ra giá vé tham quan và giờ mở cửa hôm nay là bao nhiêu?",
            "Đồng thời cho mình biết tên nghệ nhân trực tiếp thi công chi tiết này là ai?",
            "Và hiện nay ban quản lý có tổ chức sự kiện đêm nào tại đây không?",
        ]
        partial_question = f"{question.rstrip('?')}? {rng.choice(extra_asks)}"
        user_content = build_user_message(source_str, partial_question, include_app_suffix=include_app_suffix)
        teacher_prompt = (
            "Người dùng hỏi 2 ý: ý đầu CÓ trong Passage, ý phụ thứ hai (giá vé/giờ mở cửa/tên thợ phụ) KHÔNG có trong Passage.\n"
            "Hãy tạo JSON trả lời: answer_type='answered', trả lời đầy đủ ý có trong Passage, "
            "đồng thời nói tự nhiên rằng chi tiết phụ kia hiện chưa có trong tư liệu hoặc cần xem kênh chính thức; "
            "không từ chối toàn bộ câu và tuyệt đối không bịa số liệu."
        )
        result = call_teacher(client, model, HERITAGE_SYSTEM, f"{teacher_prompt}\n\n{user_content}")
        assistant_json = format_assistant_json("answered", str(result.get("answer", "")))
        return [
            {"role": "system", "content": HERITAGE_SYSTEM},
            {"role": "user", "content": user_content},
            {"role": "assistant", "content": assistant_json},
        ]

    if scenario == "multi_turn_or_social":
        if rng.random() < 0.45:
            social_q = rng.choice(SOCIAL_PROMPTS)
            user_content = build_user_message("(không có)", social_q, include_app_suffix=False)
            result = call_teacher(
                client,
                model,
                HERITAGE_SYSTEM,
                f"Người dùng chào hỏi/trò chuyện xã giao. Hãy đáp thân thiện với answer_type='conversation'.\n\n{user_content}",
            )
            assistant_json = format_assistant_json("conversation", str(result.get("answer", "")))
            return [
                {"role": "system", "content": HERITAGE_SYSTEM},
                {"role": "user", "content": user_content},
                {"role": "assistant", "content": assistant_json},
            ]

        source_str = build_passage_bundle(
            gold_passages, distractor_pool, rng, max_distractors=1, include_gold=True
        )
        setup_prompt = (
            "Từ tư liệu dưới đây, hãy tạo 1 hội thoại nối mạch gồm:\n"
            "- prior_user: câu hỏi ngắn mở đầu nhắc tên di tích/nhân vật trong tư liệu.\n"
            "- prior_assistant: 1 câu giới thiệu ngắn gọn về đối tượng đó.\n"
            "- followup_user: câu hỏi tiếp theo dùng đại từ ('nơi này', 'công trình đó', 'ông ấy') mà tư liệu trả lời được.\n"
            "- answer: câu trả lời tự nhiên cho followup_user dựa trên Passage (không nhắc chữ Passage).\n"
            "Trả về JSON gồm đúng 4 khóa: prior_user, prior_assistant, followup_user, answer.\n\n"
            f"Tư liệu:\n{source_str}"
        )
        result = call_teacher(client, model, "Bạn là chuyên gia tạo dữ liệu hội thoại RAG tiếng Việt.", setup_prompt)
        dialogue_instruction = (
            "Hội thoại trước chỉ để nối mạch và xác định đối tượng, không phải bằng chứng lịch sử. "
            "Trả lời câu hỏi hiện tại từ Passage; câu hỏi xác nhận cần xác nhận hoặc đính chính trực tiếp.\n\n"
        )
        followup_body = dialogue_instruction + build_user_message(
            source_str, str(result.get("followup_user", question)), include_app_suffix=include_app_suffix
        )
        assistant_json = format_assistant_json("answered", str(result.get("answer", "")))
        return [
            {"role": "system", "content": HERITAGE_SYSTEM},
            {"role": "user", "content": str(result.get("prior_user", "Bạn giới thiệu giúp mình địa điểm này nhé.")).strip()},
            {"role": "assistant", "content": clean_answer_text(str(result.get("prior_assistant", "Đây là một di tích tiêu biểu của miền Trung.")))},
            {"role": "user", "content": followup_body},
            {"role": "assistant", "content": assistant_json},
        ]

    # Scenario: abstain_or_scope
    if rng.random() < 0.5:
        # insufficient_evidence: chỉ đưa các Passage nhiễu không chứa đáp án
        source_str = build_passage_bundle(
            gold_passages, distractor_pool, rng, max_distractors=2, include_gold=False
        )
        user_content = build_user_message(source_str, question, include_app_suffix=include_app_suffix)
        teacher_prompt = (
            "Các Passage hiện tại KHÔNG chứa thông tin trả lời câu hỏi này.\n"
            "Hãy trả về JSON với answer_type='insufficient_evidence', và answer nói rõ tự nhiên "
            "rằng tư liệu hiện có chưa xác nhận chi tiết đang hỏi (không từ chối cộc lốc kiểu máy móc)."
        )
        result = call_teacher(client, model, HERITAGE_SYSTEM, f"{teacher_prompt}\n\n{user_content}")
        assistant_json = format_assistant_json("insufficient_evidence", str(result.get("answer", "")))
        return [
            {"role": "system", "content": HERITAGE_SYSTEM},
            {"role": "user", "content": user_content},
            {"role": "assistant", "content": assistant_json},
        ]

    # out_of_scope: khóa khu vực Tour A nhưng người dùng hỏi địa điểm ngoài phạm vi
    area_id, area_title = rng.choice(TOUR_AREAS)
    other_areas = [title for aid, title in TOUR_AREAS if aid != area_id]
    other_place = rng.choice(other_areas)
    scoped_system = HERITAGE_SYSTEM + make_area_policy(area_id, area_title)
    oos_question = f"{other_place} được xây dựng vào năm nào và có kiến trúc gì đặc biệt?"
    source_str = build_passage_bundle(
        gold_passages, distractor_pool, rng, max_distractors=1, include_gold=False
    )
    user_content = build_user_message(source_str, oos_question, include_app_suffix=include_app_suffix)
    teacher_prompt = (
        f"Người dùng đang ở tour khóa phạm vi tại '{area_title}' nhưng hỏi sang '{other_place}'.\n"
        "Hãy trả về JSON với answer_type='out_of_scope', và answer nhắc nhẹ nhàng rằng hiện đang đồng hành "
        f"tại {area_title}, chỉ nêu tên {other_place} mà không kể dữ kiện lịch sử của nơi đó."
    )
    result = call_teacher(client, model, scoped_system, f"{teacher_prompt}\n\n{user_content}")
    assistant_json = format_assistant_json("out_of_scope", str(result.get("answer", "")))
    return [
        {"role": "system", "content": scoped_system},
        {"role": "user", "content": user_content},
        {"role": "assistant", "content": assistant_json},
    ]


def collect_distractor_pool(df: pd.DataFrame) -> list[str]:
    pool: list[str] = []
    seen: set[str] = set()
    for raw_ctx in df["context"].tolist():
        for passage in parse_raw_passages(raw_ctx):
            if 40 <= len(passage) <= 1200 and passage not in seen:
                seen.add(passage)
                pool.append(passage)
    return pool


def run_offline_convert(
    df: pd.DataFrame,
    output_train: Path,
    output_valid: Path | None,
    valid_ratio: float,
    seed: int,
    include_app_suffix: bool,
) -> None:
    """Chuyển trực tiếp CSV (question, context, answer) có sẵn sang JSONL chuẩn Backend không tốn API."""
    from finetune import TrainerClass

    helper = TrainerClass(
        base_model_id="Qwen/Qwen3-4B",
        output_dir="tmp",
        train_file="",
        valid_file="",
        include_app_suffix=include_app_suffix,
        seed=seed,
    )
    distractor_pool = collect_distractor_pool(df)
    rows = df.to_dict(orient="records")
    records: list[dict] = []

    for idx, row in enumerate(tqdm.tqdm(rows, desc="Converting CSV -> JSONL")):
        try:
            rng = random.Random(seed + idx)
            messages = helper.csv_row_to_messages(row, distractor_pool=distractor_pool, rng=rng)
            records.append({"messages": messages})
        except ValueError as exc:
            print(f"Bỏ qua dòng {idx}: {exc}")

    rng = random.Random(seed)
    rng.shuffle(records)

    output_train.parent.mkdir(parents=True, exist_ok=True)
    if output_valid and 0.0 < valid_ratio < 1.0 and len(records) >= 10:
        output_valid.parent.mkdir(parents=True, exist_ok=True)
        split_at = max(1, int(len(records) * (1.0 - valid_ratio)))
        train_part, valid_part = records[:split_at], records[split_at:]
        with output_train.open("w", encoding="utf-8") as fh:
            for item in train_part:
                fh.write(json.dumps(item, ensure_ascii=False) + "\n")
        with output_valid.open("w", encoding="utf-8") as fh:
            for item in valid_part:
                fh.write(json.dumps(item, ensure_ascii=False) + "\n")
        print(f"Đã xuất {len(train_part)} mẫu train -> {output_train} | {len(valid_part)} mẫu valid -> {output_valid}")
    else:
        with output_train.open("w", encoding="utf-8") as fh:
            for item in records:
                fh.write(json.dumps(item, ensure_ascii=False) + "\n")
        print(f"Đã xuất {len(records)} mẫu -> {output_train}")


def main():
    parser = argparse.ArgumentParser(
        description="Sinh hoặc chuyển đổi dữ liệu JSONL chuẩn Backend HeritageGraph"
    )
    parser.add_argument("--mode", choices=["generate", "convert"], default="generate",
                        help="'generate': gọi OpenAI sinh 4 kịch bản thực tế | 'convert': đổi CSV có sẵn sang JSONL offline")
    parser.add_argument("--input_csv", type=str, default="train.csv")
    parser.add_argument("--output_file", type=str, default="data/train.jsonl")
    parser.add_argument("--valid_file", type=str, default="data/valid.jsonl",
                        help="Chỉ dùng cho --mode convert để tự tách tập valid (để rỗng nếu không tách)")
    parser.add_argument("--valid_ratio", type=float, default=0.1)
    parser.add_argument("--model", type=str, default="gpt-4o-mini")
    parser.add_argument("--start_idx", type=int, default=0)
    parser.add_argument("--end_idx", type=int, default=1000)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--no_app_suffix", action="store_true")
    args = parser.parse_args()

    df = pd.read_csv(args.input_csv, keep_default_na=False)
    output_path = Path(args.output_file)

    if args.mode == "convert":
        valid_path = Path(args.valid_file) if args.valid_file.strip() else None
        run_offline_convert(
            df=df,
            output_train=output_path,
            output_valid=valid_path,
            valid_ratio=args.valid_ratio,
            seed=args.seed,
            include_app_suffix=not args.no_app_suffix,
        )
        return

    import openai

    load_dotenv(find_dotenv())
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Thiếu biến môi trường OPENAI_API_KEY cho --mode generate")
    client = openai.OpenAI(api_key=api_key)

    distractor_pool = collect_distractor_pool(df)
    output_path.parent.mkdir(parents=True, exist_ok=True)

    existing_count = 0
    if output_path.exists():
        with output_path.open("r", encoding="utf-8") as fh:
            existing_count = sum(1 for line in fh if line.strip())
        print(f"Tìm thấy {existing_count} mẫu sẵn có tại {output_path}, sẽ ghi nối tiếp (append).")

    subset = df.iloc[args.start_idx : args.end_idx]
    written = 0
    with output_path.open("a", encoding="utf-8") as out_fh:
        for index, row in tqdm.tqdm(subset.iterrows(), total=len(subset), desc="Generating JSONL"):
            question = str(row.get("question", "")).strip()
            gold_passages = parse_raw_passages(row.get("context", ""))
            if not question or not gold_passages:
                continue

            rng = random.Random(args.seed + int(index))
            scenario = choose_scenario(rng)
            try:
                messages = generate_sample_with_teacher(
                    client=client,
                    model=args.model,
                    question=question,
                    gold_passages=gold_passages,
                    distractor_pool=distractor_pool,
                    scenario=scenario,
                    rng=rng,
                    include_app_suffix=not args.no_app_suffix,
                )
                payload = json.loads(messages[-1]["content"])
                if payload.get("answer_type") not in VALID_ANSWER_TYPES:
                    continue
                out_fh.write(json.dumps({"scenario": scenario, "messages": messages}, ensure_ascii=False) + "\n")
                out_fh.flush()
                written += 1
            except Exception as exc:
                print(f"Lỗi tại dòng {index} ({scenario}): {exc}")
                continue

    print(f"Hoàn tất! Đã ghi thêm {written} mẫu vào {output_path}.")


if __name__ == "__main__":
    main()
