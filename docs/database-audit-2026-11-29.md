# Rà soát database HeritageGraph — 2026-11-29

## Phạm vi và trạng thái

Đã đọc schema, constraints, indexes, triggers và thống kê tổng hợp trên database
`heritagegraph` qua tunnel local 5433. Các truy vấn chạy trong transaction READ ONLY.
Không đọc nội dung tài khoản, không sửa dữ liệu/schema, không chạy test/build.
Đối chiếu với ORM, API, frontend và migration trong checkout hiện tại.
Đây là kế hoạch đề xuất, chưa phải thay đổi đã triển khai hay xác nhận về backend
dev đang chạy. Repo đang có các thay đổi Story/Metaverse và chatbot chưa commit.

Database có 30 bảng, 17 heritage, 13 scene, 3 model_asset, 2 bản dịch của 1 heritage,
4 interactive, 4 interactive_highlight và 82 passage. Các bảng chat hiện không có
bản ghi. Bảng rỗng không đồng nghĩa không còn được sử dụng. `pg_stat_user_tables`
cho số dòng ước lượng không khớp thực tế; số liệu trên lấy từ COUNT trực tiếp.

## Các vấn đề đã xác nhận

| Ưu tiên | Vấn đề | Bằng chứng | Hướng xử lý |
| --- | --- | --- | --- |
| P0 | Đọc và ghi profile dùng hai schema | GET `/api/profile/me` đọc `profiles`; PUT dùng `UserProfile` ánh xạ `user_profile`, FK tới `admin_account`. Database chỉ có `profiles` và `account`. | Dùng `profiles` và `account` làm bảng chuẩn. Ánh xạ các trường hiện có và chốt các trường API cần lưu trước khi bổ sung. Không tạo bảng profile thứ hai. |
| P0 | ORM chat lệch kiểu và cột | DB `chat_session.id`, `chat_message.id`, `message_citation.message_id` là BIGINT; ORM khai báo UUID. ORM khai báo `chat_session.user_agent`, `chat_message.corpus_version`, `chat_feedback` nhưng DB không có. | Truy vết luồng chat nào được mount trước; đồng bộ đúng kiểu, kiểm tra dữ liệu được ghi/đọc. Không chuyển ID đang có sang UUID để khớp model cũ. Không tạo bảng/cột chỉ vì model có khai báo. |
| P1 | ID account không đồng nhất | `account.id` BIGINT nhưng `conversation.account_id` INTEGER; nhiều model ID khác dùng INTEGER trong khi DB dùng BIGINT. | Chuẩn BIGINT cho các khóa account/heritage/scene hiện dùng BIGINT; giữ UUID của conversation và message_citation. Kiểm tra tất cả FK và sequence. |
| P1 | Nhiều nguồn mô tả schema | Có SQL độc lập bên cạnh Alembic, hai cây ORM `models/` và `common/models/`, `schema.sql` và tài liệu schema cũ. | Xác định entrypoint đang deploy và một bộ model/migration chuẩn. Đối chiếu imports trước khi loại bản cũ. Đồng bộ migration trên DB trống và DB nâng cấp. |
| P1 | Nội dung đa ngôn ngữ lưu hai nơi | `heritage` có title/tagline/headline/description; `heritage_translation` cũng có các trường này. Chỉ 1/17 heritage có bản dịch. Bản tiếng Việt của heritage đó khớp title/description gốc; bản tiếng Anh khác là dữ liệu dịch hợp lệ. | Chọn nguồn chuẩn và quy tắc fallback; backfill bản ngôn ngữ chính trước khi ngừng ghi cột gốc. Không xóa bảng dịch hoặc coi bản tiếng Anh khác là lỗi. |
| P1 | Model thế giới lưu theo nhiều cách | `heritage.exterior_model_url`, `interior_model_url`, `metaverse_model_url`, cộng với `model_asset` theo scene. | Phân biệt asset cấp heritage và override cấp scene; đề xuất bảng `heritage_model_asset` có role exterior/interior/metaverse. Giữ nguyên thứ tự ưu tiên scene override, exterior/interior và model riêng Metaverse. Chuyển dữ liệu rồi mới ngừng dùng URL cũ. |
| P1 | Thiếu ràng buộc dữ liệu heritage | DB cho phép title NULL trong khi DTO/ORM cần title; không có CHECK cho publish_state và tọa độ. Hiện 0 title trống, 0 tọa độ sai. | Thêm ràng buộc sau khi chốt tập trạng thái hiện dùng; không tự sửa dữ liệu lịch sử. |
| P1 | Có nội dung published nhưng chưa thể tham quan Story | 12 bản ghi `experience_type='story'`, `publish_state='published'` chưa có scene. | Phân biệt xuất bản trang giới thiệu với sẵn sàng tham quan; không tự chuyển 12 bản ghi thành draft hoặc tự tạo scene. Chốt quy tắc publish/readiness với sản phẩm. |
| P2 | Index trùng cấu trúc | Ba cặp dưới đây có cùng khóa, operator class, collation, thứ tự và predicate; mỗi cặp gồm UNIQUE và index thường. | Giữ UNIQUE, loại index thường sau khi xác nhận nó không có dependency riêng. Không tạo thêm index khi chưa có truy vấn chứng minh cần. |
| P2 | Timestamp và kiểu dữ liệu chưa thống nhất | account/profiles liên quan dùng timestamp không timezone ở một số bảng; heritage/chat dùng timestamptz. Không có custom trigger cập nhật timestamp dù TimestampMixin nhắc tới trigger. `profiles.phone_number` là INTEGER. | Chốt timezone của dữ liệu cũ trước chuyển đổi; thống nhất cơ chế updated_at. Số điện thoại dùng TEXT nếu tiếp tục lưu trường này. Không suy đoán timezone hoặc khôi phục số 0 đã mất. |

### Index có thể loại sau khi kiểm tra dependency

| Index thường | Index UNIQUE đã bao phủ |
| --- | --- |
| `idx_account_email` | `account_email_key` |
| `idx_account_username` | `account_username_key` |
| `idx_scene_heritage_sequence` | `uq_scene_heritage_sequence` |

`idx_interactive_scene` và `idx_model_asset_scene` còn có khả năng được bao phủ bởi
tiền tố của index UNIQUE tương ứng. Chưa coi chúng là index trùng hoàn toàn;
cần xem kích thước, dependency và truy vấn thực tế trước khi quyết định.

## Cột trống không phải bằng chứng cột thừa

Trong 17 heritage, các cột sau đều NULL: `ambient_audio_alt_url`, `launch_date`,
`presented_by_logo_url`, `publish_date`, `transition_sfx_url`.

`ambient_audio_alt_url` và `transition_sfx_url` đang được player dùng;
`presented_by_logo_url` được trang giới thiệu dùng; `publish_date` được homepage,
map và library dùng. Không xóa các cột này chỉ vì dữ liệu hiện chưa điền.
`launch_date` là ứng viên rà soát thêm, chưa được xác nhận không có consumer ngoài repo.

`title`, `headline`, `tagline`, `description` có chức năng biên tập khác nhau.
Chỉ 1/17 bản ghi có description bằng tagline, 0 bản ghi có headline bằng title;
không đủ căn cứ gộp các trường này thành một cột.

Các bảng `link`, `media_item`, `scene_highlight`, bảng chat và bảng thành tích có
thể đang rỗng nhưng liên quan tính năng đã có; không đưa vào danh sách DROP mặc định.
Các model Knowledge/GraphRAG cần đối chiếu với luồng OpenSearch hiện tại; không tự
tạo lại toàn bộ schema cũ hay thay retrieval strategy trong đợt chuẩn hóa này.

## Kế hoạch triển khai cần duyệt

### Đợt 1: Đồng bộ và làm sạch cấu trúc hiện tại

1. Lưu schema/data backup của môi trường đích và thử restore trên DB tách biệt
   trước khi áp dụng migration. Việc backup/restore hay tạo DB sẽ được thực hiện
   khi được duyệt, chưa chạy trong bước audit.
2. Lập bảng đối chiếu cột/type/default/nullability giữa DB và ORM đang được sử dụng.
   Ưu tiên profile, account, chat và ID; không thêm các entity cũ chỉ để làm metadata khớp.
3. Sửa ORM/service trong `apps/backend/models/{user,admin,chat,heritage,scene,model_asset}.py`,
   `api/profile.py`, các service trực tiếp liên quan, và những model ở `common/`
   nếu được xác nhận vẫn hoạt động. API giữ tương thích; thay đổi contract phải
   chốt trước. Danh sách file cuối cùng phụ thuộc đường import đã xác minh.
4. Tạo Alembic migrations có preflight và rollback: đồng bộ FK BIGINT cần thiết,
   thêm constraints heritage đã chốt và loại ba index trùng xác nhận ở trên.
   Không DROP bảng/cột dữ liệu trong đợt 1.
5. Hợp nhất lịch sử SQL độc lập với Alembic bằng migration lặp an toàn. Không stamp
   revision như thể đã chạy khi schema thực tế chưa đạt revision đó. Các SQL
   Story/Metaverse đã áp dụng nhưng ledger chưa cập nhật phải được ghi nhận rõ.
6. Chạy targeted tests cho profile đọc/ghi, ID/FK, constraints và API heritage/chat;
   kiểm tra upgrade/downgrade trên DB tách biệt, rồi mới áp dụng vào môi trường đích.

### Đợt 2: Giảm cột và thống nhất nội dung/asset

1. Chốt nguồn dữ liệu dịch và fallback, rồi backfill đủ bản ngôn ngữ chính.
2. Chốt bảng asset cấp heritage, chuyển ba URL model sang bảng đó, bảo toàn override
   theo scene và kiểm tra cả Story/Metaverse trên frontend.
3. Cập nhật DTO/service để API cũ vẫn trả các trường cần cho frontend trong giai đoạn chuyển tiếp.
4. Chỉ ngừng ghi và DROP cột cũ sau khi đối chiếu dữ liệu, xác nhận không còn consumer,
   có rollback và được duyệt danh sách xóa cụ thể. Không xóa hàng loạt ở lần migration đầu.

Rủi ro chính: sai ánh xạ profile gây mất thông tin, đổi ID làm hỏng FK, bỏ URL model
làm gãy tour, bỏ cột gốc trước backfill làm mất nội dung. Cần giải quyết tính đúng
và tính nhất quán trước khi tối ưu tốc độ; quy mô hiện tại chưa chứng minh cần
partition, cache mới hoặc thêm nhiều index.
