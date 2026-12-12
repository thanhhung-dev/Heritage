# Train thử Qwen3-4B QLoRA trên Kaggle

## Bộ v3: lịch sử, tư vấn và câu gài bẫy

`heritage-train-v3.csv` gồm **298 mẫu train**: 242 mẫu v2 (226 train và 16
tư vấn) với 4 câu được viết lại và 56 câu mới. `heritage-valid-24.csv` giữ nguyên
24 mẫu để kiểm tra trong quá trình train. 60 mẫu sửa/thêm nằm ở
`finetune_llm/knowledge_v3_examples.jsonl`, có trích đoạn kiểm tra nguyên văn
từ `knowledge/curated/vi/`: mốc lịch sử cần phân biệt, lựa chọn tham quan nhiều ý theo
sở thích, thời gian và ngân sách cả nhóm (kèm lọc đoạn nhiễu khác địa điểm),
tính tiền vé phân biệt vé riêng/combo, bác bỏ giả định sai, và báo thiếu bằng chứng
với dữ kiện hiện hành hoặc yêu cầu gài bẫy.
Prompt train khớp với prompt trả lời có nguồn của backend: chỉ kể điều có nguồn;
giải thích đủ ý mà không tự thêm dữ kiện; giá vé trong tài liệu có mốc thời gian,
không tự gọi là giá hiện tại.

CSV v3 đã được tạo sẵn. Chỉ tạo lại khi file CSV v3 **chưa tồn tại** và checkout
có cả `knowledge/curated/vi/` lẫn
`finetune_llm/evaluation/eval-365-frozen.jsonl`:

```sh
python finetune_llm/build_knowledge_v3.py
```

Script không ghi đè CSV cũ hoặc v3 và từ chối đoạn trích không có trong hồ sơ,
câu hỏi trùng tập valid/365 câu đánh giá, hoặc passage trùng valid. Để đóng gói
v3 cho Kaggle, không thêm `--advice`: 16 mẫu tư vấn đã ở trong CSV v3.

```sh
python finetune_llm/prepare_kaggle.py --output_dir tmp/knowledge-v3-kaggle
```

Đây là **dữ liệu để train**, chưa phải adapter đã train hay kết quả chứng minh
QLoRA hơn Base. Cần chạy QLoRA và đối chiếu độc lập trên 365 câu giữ riêng,
đặc biệt xem lại câu lịch sử, tư vấn và gài bẫy trước khi thay model đang phục vụ.

## Bộ tri thức v2 (chưa huấn luyện)

`heritage-train-v2.csv` (226 mẫu), `heritage-advice-v2.csv` (16 mẫu) và
`heritage-valid-v2.csv` (24 mẫu) giữ nguyên dữ liệu cũ, bổ sung 18 mẫu lịch sử,
gài bẫy và tư vấn từ `finetune_llm/knowledge_v2_examples.jsonl`. Mỗi mẫu mới có
đoạn nguồn trích nguyên văn từ `knowledge/curated/vi/`. Giá vé và lịch tham quan
chỉ phản ánh thời điểm của tài liệu, không xác nhận tình trạng hiện tại.

Để tạo lại ba CSV ở checkout có đủ cây `knowledge/` và bộ đánh giá giữ riêng
`finetune_llm/evaluation/eval-365-frozen.jsonl`, chạy
`python finetune_llm/build_knowledge_v2.py` **chỉ khi ba CSV v2 chưa tồn tại**.
Script không ghi đè dữ liệu hiện có, kiểm tra nguồn, câu hỏi trùng và sự trùng
passage giữa train/valid; không dùng 365 câu đánh giá để huấn luyện. Muốn tạo
gói Kaggle từ ba CSV v2 đã có:

```sh
python finetune_llm/prepare_kaggle.py --train heritage-train-v2.csv --advice heritage-advice-v2.csv --valid heritage-valid-v2.csv --output_dir tmp/knowledge-v2-kaggle
```

Các bước notebook bên dưới áp dụng cho mọi gói: bộ gốc có 224/24, v2 có
242/24, v3 có 298/24 mẫu train/valid. Việc bổ sung dữ liệu chưa chứng minh
model trả lời chính xác hơn; cần train lại và đối chiếu Base/QLoRA trên bộ 365
câu giữ riêng trước khi kết luận.

Gói `heritage-qwen3-4b-kaggle.zip` gồm `train.csv` (số mẫu theo bộ đã chọn),
`valid.csv` (24 mẫu), `finetune.py`, `requirements.txt` và hướng dẫn này.
Bản 216/24 đã được chia lại theo nhóm passage; khi thêm mẫu mới,
`prepare_kaggle.py` kiểm tra lại để hai tập không trùng đoạn nguồn nguyên văn.
Điều này chưa loại trừ các đoạn diễn đạt lại từ cùng tài liệu và không chứng
minh nhãn hoặc nguồn lịch sử đúng. Một mẫu về lịch bài chòi cuối tuần đã chuyển sang
`insufficient_evidence`, vì nguồn không cho biết lịch còn đúng vào cuối tuần
khách định đi.

Tám mẫu mới trong `heritage-advice-train.csv` lấy chi tiết từ hồ sơ có nguồn ở
`knowledge/curated/vi/` của checkout tại thời điểm chuẩn bị gói, không dùng
`knowledge/tour-context/`. Các passage là đoạn chọn lọc để huấn luyện cách
tư vấn, không phải bảo đảm những hồ sơ này đã được xuất bản vào RAG đang chạy.
Đối chiếu nguồn gốc trong checkout trước khi thay dữ liệu:

| Mẫu tư vấn | Hồ sơ tri thức (`knowledge/curated/vi/`) |
| --- | --- |
| An Định: góc chụp, ứng xử; phim và lịch sử; cầu thang hôm nay | `Hue/dia-diem/an-dinh/tham-quan/gioi-tre-check-in-va-trai-nghiem.md` |
| Thủy Sơn: gia đình ít leo bậc | `DaNang/dia-diem/danh-thang-ngu-hanh-son/thuy-son/du-lich-va-tham-quan.md` |
| Thủy Sơn: văn khắc | `DaNang/dia-diem/danh-thang-ngu-hanh-son/dia-diem-tham-quan.md` |
| Tự Đức: tham quan cảnh hồ | `Hue/dia-diem/lang-tu-duc/tham-quan/huong-dan-tham-quan.md` |
| Tượng đài Mẹ Việt Nam Anh hùng: trẻ nhỏ | `DaNang/dia-diem/quan-the-tuong-dai-me-viet-nam-anh-hung/tham-quan/huong-dan-tham-quan.md` |
| Hòa Khiêm: hiện vật trưng bày cuối tuần này | `Hue/dia-diem/dien-hoa-khiem/tham-quan/tu-van-tim-hieu-co-vat.md` |

Prompt train và prompt trả lời có nguồn ở backend dùng cùng quy tắc: thiếu hoặc
chỉ có một phần bằng chứng thì báo thiếu để backend có thể tra Tavily; sau khi
nguồn bổ sung được đưa vào dưới dạng `[Passage]`, chỉ trả `answered` khi đủ căn
cứ cho mọi ý và thông tin hiện hành phù hợp với thời điểm được hỏi. QLoRA không
tự gọi Tavily. Các bộ CSV chưa có cặp mẫu trước/sau Tavily hay nguồn web đã kiểm
chứng, nên không thể dùng nó để kết luận chất lượng lượt trả lời sau tra web.

1. Tạo **private Kaggle Dataset** và upload file ZIP. Tạo Kaggle Notebook mới,
   thêm Dataset này bằng **Add Input**, bật GPU và Internet trong Settings.
   Không upload token hoặc `.env` cùng Dataset.
2. Chạy các cell dưới đây theo thứ tự. Kaggle có thể đã giải nén ZIP trong
   `/kaggle/input/`; cell đầu ưu tiên các file đã giải nén, nếu không có mới
   giải nén ZIP. Sao chép vào `/kaggle/working/` vì thư mục input chỉ cho đọc.

```python
from pathlib import Path
import os
import shutil
import zipfile

inputs = Path('/kaggle/input')
sources = [
    p.parent for p in inputs.rglob('finetune.py')
    if (p.parent / 'train.csv').is_file()
    and (p.parent / 'valid.csv').is_file()
    and (p.parent / 'requirements.txt').is_file()
]
work = Path('/kaggle/working/heritage-qlora')
work.mkdir(parents=True, exist_ok=True)
if len(sources) == 1:
    for name in ('train.csv', 'valid.csv', 'finetune.py', 'requirements.txt'):
        shutil.copy2(sources[0] / name, work / name)
else:
    archives = list(inputs.rglob('heritage-qwen3-4b-kaggle.zip'))
    assert not sources and len(archives) == 1, f'Cần attach đúng một bộ dữ liệu: {sources}, {archives}'
    with zipfile.ZipFile(archives[0]) as archive:
        archive.extractall(work)
os.chdir(work)
print('Dữ liệu sẵn sàng tại', work)
```

```python
!nvidia-smi
%pip install -r requirements.txt
```

3. **Kiểm tra token trước khi train**. Trainer giới hạn 3.072 token; nếu vượt,
   nó có thể cắt cụt đáp án. Cell này dừng trước khi tải model 4-bit khi có
   mẫu quá dài. Mức này dùng thêm VRAM so với 2.048; xác nhận GPU bằng
   `nvidia-smi` và theo dõi lỗi thiếu bộ nhớ khi train.

```python
from transformers import AutoTokenizer
from finetune import TrainerClass

trainer = TrainerClass('Qwen/Qwen3-4B', '/kaggle/working/output_ckp', 'train.csv', 'valid.csv', max_length=3072)
tokenizer = AutoTokenizer.from_pretrained('Qwen/Qwen3-4B')
too_long = []
for filename in ('train.csv', 'valid.csv'):
    for row_number, messages in enumerate(trainer._read_records(filename), start=2):
        ids = tokenizer.apply_chat_template(messages, tokenize=True, enable_thinking=False)
        if len(ids) > trainer.max_length:
            too_long.append((filename, row_number, len(ids)))
print(f'Mẫu vượt {trainer.max_length} token:', too_long[:20], 'tổng:', len(too_long))
assert not too_long, 'Cần rà và rút gọn passage trước khi train'
```

4. Chỉ chạy train nếu preflight không báo mẫu vượt giới hạn:

```python
!python finetune.py --train_file train.csv --valid_file valid.csv \
  --output_dir /kaggle/working/output_ckp --max_length 3072
```

5. Đóng gói adapter cuối cùng, rồi **Save Version** để giữ output của Notebook
   hoặc tải file ZIP trong tab Output. Không cần `HF_TOKEN` nếu chỉ lưu tại Kaggle.

```python
from pathlib import Path
import zipfile

adapter = Path('/kaggle/working/output_ckp')
assert (adapter / 'adapter_model.safetensors').exists()
archive_path = Path('/kaggle/working/heritage-qwen3-4b-adapter.zip')
with zipfile.ZipFile(archive_path, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for file in adapter.iterdir():
        if file.is_file():
            archive.write(file, file.name)
print(archive_path)
```

Đây là **adapter PEFT**, không phải GGUF hoặc bản đã merge. `eval_loss` trên
24 mẫu chỉ dùng để theo dõi run; cần test độc lập và review chất lượng trước khi
thay model phục vụ. Không dùng `finetune_llm/gen_data.py` hoặc các lệnh FP16/BF16
trong `docs/training.md` cho gói QLoRA này.
