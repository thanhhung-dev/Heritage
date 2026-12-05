# Bộ khung tour 3D

## Luồng đang chạy

`content/[slug]/layout.tsx` giữ một `HeritageCanvas` xuyên suốt landing và các scene. F5/link scene mới quay về loading; chỉ mở Start sau khi GLB giải mã thành công. Thanh loading của trang content hiện **% tải GLB thật** (`model-loader` đọc body theo luồng và chia cho `Content-Length`, báo qua `onProgress` → `modelProgress` trong context); tour không có model thì vào ngay, model lỗi thì hiện thông báo qua `useHeritageTour().modelError`. `HeritageViewer` ghép **điều khiển 3D + giao diện**, không tạo canvas thứ hai.

Three.js và types đã cài. Model Tự Đức load trực tiếp từ R2 (`https://pub-2fc54e5237344dc9b845f2ff2c9309f8.r2.dev/TuDuc/TuDuckt.glb`, lưu trong `model_asset.file_url`) — bucket đã bật CORS cho origin của app nên không cần rewrite qua Next nữa. Nếu đổi sang custom domain thì nhớ thêm host đó vào `R2_ALLOWED_ASSET_HOSTS`. Decoder KTX2/Basis ở `public/three/basis/`, Draco glTF ở `public/three/draco/` (kèm license).

## Chat tạm thời trong tour và trang chat

- Hai giao diện dùng chung `useConversationSession` và gửi `POST /api/chat`, không dùng `/api/chat/message`.
- Mỗi lượt gửi lại tối đa 6 tin nhắn gần nhất, tổng 6.000 ký tự; vẫn truyền phạm vi di sản, cảnh và điểm đang chọn. Đổi cảnh trong cùng tour giữ lịch sử, cập nhật context cho lượt gửi tiếp theo.
- Không tạo/lưu `conversation_id`, không tự đọc lịch sử server. Hội thoại chỉ nằm trong bộ nhớ giao diện; tải lại trang, mở phiên mới hoặc đổi phạm vi sẽ bắt đầu lại. Dữ liệu hội thoại đã lưu trước đây không bị xóa.
- Chuyển endpoint không bỏ retrieval của backend và không thêm fallback trả lời khi model/kho dữ liệu lỗi.
- Kiểm tra cutover: 4 targeted tests và TypeScript đã qua; smoke trình duyệt dùng hook thật với response giả lập xác nhận lượt thứ hai của tài khoản đăng nhập giữ history, cập nhật cảnh, reset phiên và không khôi phục khi reload. Trang Next local không phản hồi trong lần kiểm tra; chưa xác minh giao diện tích hợp hoặc model thật.

## Audio môi trường, chuyển cảnh và highlight

API `/api/heritages/{slug}/tour` và fixture `tour.json` dùng cùng contract:

- `payload.heritage.ambient_audio_url`: ambience chính (ví dụ ngoại thất), phát lặp trong player, không dừng khi Pause narration.
- `payload.heritage.ambient_audio_alt_url`: ambience phụ (ví dụ nội thất). Scene có `use_ambient_audio_alt: true` chọn track này; overview cũng hỗ trợ cờ đó. Tapestry Petra dùng hai track ngày/đêm, không phải hai track ngoại thất/nội thất.
- `payload.heritage.transition_sfx_url`: URL whoosh riêng của di sản, nếu có thì ưu tiên hơn SFX chung. Thiếu/rỗng thì frontend dùng whoosh mặc định trong `player/audio-config.ts`; không cần gán URL cho từng di sản. Phát khi camera bay giữa scene/góc nhìn/điểm tương tác, âm lượng 20%; không phát lúc mở s0 lần đầu hoặc chuyển scene tức thì.
- `scene.interactive[].highlights[].audio_url`: tự phát khi mở popup; dừng khi đóng, đổi highlight/scene hoặc thu gọn panel. Nếu trình duyệt chặn autoplay, người xem vẫn bấm Play trong popup được.

SFX giao diện dùng chung ở `player/audio-config.ts`: `new_whoosh.mp3` cho chuyển camera và `explore_more.mp3` báo nút Dive Deeper/Explore in 3D xuất hiện. Cue xuất hiện trễ 700 ms, âm lượng 20%, chỉ phát một lần mỗi lần CTA được mở khóa (dùng chung cho desktop/mobile). Pause narration không mở CTA và không phát cue; kết thúc/Skip mới mở. Đổi scene, Replay, vào 3D hoặc rời player sẽ hủy timer và dừng cue cũ. Mute/unmute không phát lại cue. Hai SFX không phát chồng nhau, không dừng ambience. Chưa thêm âm thanh bước chân/orb. Hai URL mặc định vẫn tải từ host Tapestry bên ngoài; khi có asset được phép sử dụng trên R2 của dự án thì thay tại cấu hình chung, không cần thêm bảng/migration.

Mute chung áp dụng cho narration, ambience, SFX và media trong popup. Đổi scene cùng track không tua ambience về đầu; đổi track dừng track cũ. Ẩn tab dừng ambience/SFX và popup media; quay lại chỉ ambience tự tiếp tục. Tháo player giải phóng audio và listeners. Ambience bị chặn autoplay sẽ thử lại ở thao tác tiếp theo.

URL ambience/highlight chưa có vẫn giữ `null`: không tải audio nội dung, không lấy track ambience kia thay thế và không mượn audio Petra cho Tự Đức. Chỉ hai SFX giao diện có mặc định dùng chung như trên. Trường mới optional ở frontend để đọc được API cũ. Backend chuẩn hóa URL riêng trong DB qua `AssetUrlPolicy`; có thể lưu R2 object key hoặc URL thuộc host được cho phép. URL SFX mặc định thuộc cấu hình frontend, không đi qua AssetUrlPolicy của backend.

Migration mới: `apps/backend/migrations/2026-11-07_tour_audio.sql` (chưa chạy). Cần áp dụng migration sau khi được duyệt **trước khi chạy backend với models mới trên DB cũ**: initializer hiện có khả năng tự thêm cột nhưng không giữ default/nullability của ORM. Migration không điền URL hay sửa liên kết audio hiện có.

## Hai file thế giới (ngoài / trong)

Tapestry đổi set theo cảnh. Với GLB, cùng ý đó nằm trên di sản:

- `heritage.exterior_model_url` là file mặc định. Tour trả nó ở `modelUrl`. Thiếu thì vẫn lấy `model_asset` của overview hoặc scene đầu.
- `heritage.interior_model_url` là file trong. Scene có `use_interior_model: true` mới dùng file này. Không có URL thì cảnh đó ở lại file mặc định, không mượn file kia.
- `scene.models` nếu có GLB thì thắng cả hai URL trên. Nhiều GLB thì `lod_level` nhỏ nhất là file đầy đủ, mức cao nhất là bản thô: hiện bản thô trước, file đầy đủ thay khi tải xong và không che màn hình. Chỉ một GLB, hoặc chỉ `interior_model_url`, thì không có bản thô.
- Đổi cảnh sang URL khác thì ẩn file đang xem, hiện file kia (cache trong phiên engine, không tải lại). Nâng từ bản thô lên file đầy đủ thì giữ bản thô cho tới khi file kia sẵn sàng. Lỗi file kia không hạ model của cả tour.
- Chỉ cảnh `use_interior_model`: màn Loading giữa chờ khung mesh, rồi tắt. Thanh trên cùng tải texture và tắt khi texture đã gắn. Model ngoài vẫn chờ file đầy đủ ở splash.
- Không dùng `use_ambient_audio_alt` để chọn file.


## Mây động

Mây trong tour dùng `scene.sky.cloudCoverage` và `cloudDensity` hiện có; một trong hai bằng 0 hoặc thiếu thì giữ trời quang. `three/clouds.ts` dựng lớp mây trôi chậm, đổi sắc theo độ cao mặt trời, nằm sau model và không dịch chuyển theo vị trí camera. Mây vẫn trôi khi Pause narration.

Nền trời tiếp tục được nướng thành cubemap; PMREM/ánh sáng chỉ cập nhật khi đổi preset, không nướng lại theo chuyển động mây. Noise texture được tạo một lần, không tải thêm asset hay thư viện. Khi cảnh đứng yên, mây yêu cầu tối đa 24 frame/giây trên desktop và 15 trên mobile. Ẩn tab hoặc bật `prefers-reduced-motion` sẽ dừng chuyển động; tháo engine giải phóng geometry, material và texture.

## Dev Scene Editor

Chỉ có khi chạy `npm run dev`. Trong scene, bấm **DEV · Scene Editor**, hoặc mở
`/content/lang-tu-duc/s1?dev=scene`. Production bỏ qua tham số này và vẫn hiện tour thường.

- Chọn A hoặc B để xem góc đã lưu; xoay/kéo/zoom model rồi bấm **Lấy góc … từ camera** để chụp góc mới. Có thể chỉnh Position, Target và FOV (Enter hoặc blur để áp dụng).
- Lấy đủ A/B rồi bấm Play hoặc kéo timeline. Scene có narration dùng thời lượng và đồng hồ audio thật, không autoplay khi vào editor. Scene không có audio cho nhập thời lượng preview.
- Scene dùng `camera.path_url` cần chủ động **Chuyển sang A → B** trước khi chỉnh. Chỉ bản nháp đổi; path gốc không bị xóa.
- **Lưu nháp** lưu riêng theo di sản + scene ID + scene key trong localStorage của trình duyệt hiện tại. **Xuất JSON** tải tài liệu `*.scene-draft.json` có version, định danh scene, nội dung, hai pose và thời lượng; đây **không phải** payload cập nhật API. Chưa có import hoặc publish vào backend.
- **Khôi phục** đưa editor về dữ liệu gốc, chưa ghi đè bản nháp đã lưu. **Thoát Dev** mở player thường từ dữ liệu gốc. Thay đổi chưa lưu được cảnh báo khi bấm đổi scene/thoát hoặc reload/đóng tab.
- Editor thay thế `HeritageViewer`, dùng lại canvas/engine đang có; không mount đồng thời hai player ghi camera. Khi rời editor, dừng preview, audio và camera path.

## Chạy thử dữ liệu Tapestry

Mở `/content/tapestry-test`, chờ tải rồi Bắt đầu trải nghiệm. Trang này đọc `features/tour/tour.json`, không gọi backend và không dùng tọa độ Petra cho model Tự Đức.

- `modelUrl`: GLB Petra từ `threeJS_sets` trong HTML, vẫn tải trực tiếp CDN nguồn (hiện có CORS). Không sao chép asset sang R2 hoặc public.
- `payload`: 1 overview, 7 scene; camera start/zoom, interactive camera và 10 marker/popup join theo ID nguồn.
- `playback`: narration/VTT tiếng Anh (`*_1`), 14 GLB highlight theo timeline. `endSeconds: null` giữ hiện đến khi đổi scene. `exploreArea` + `exploreTitle`/`exploreDescription` là dữ liệu của chế độ đi bộ (chỉ s6 có) — xem mục **Chế độ đi bộ** bên dưới.
- Nút góc **Dive Deeper** chỉ hiện sau khi narration của scene kết thúc (hoặc Skip Voiceover), và scene có `interactive` (s2–s6). Đổi scene hoặc Replay narration sẽ ẩn lại; scene không có audio được coi là đã kết thúc. Bấm để tạm dừng audio và bay tới camera khu vực trong JSON. Cảnh `free_explore` (s6) đổi nhãn thành **Explore in 3D** và mở **chế độ đi bộ có hàng rào**; `free` mới là free orbit.
- **Chế độ điểm tương tác là một URL, không phải state:** `lib/tour-routes.ts` gom hình dạng URL về một chỗ —
  `/content/{slug}` (splash) · `/content/{slug}/{sceneKey}` (đang xem cảnh) · `/content/{slug}/{sceneKey}/int` (3D mode).
  Dive Deeper `router.push` tới `/int`; Exit 3D Mode push ngược về URL cảnh. `useTourPlayer` **suy ra** `exploreMode` từ cờ `interactiveRoute` mà layout truyền xuống, **không** giữ state riêng cho nó: giữ hai nguồn cho cùng một thông tin là mầm lệch (bấm Exit thì state tắt mà URL vẫn `/int`; F5 vào `/int` thì state rỗng). Nhờ vậy Back/Forward chạy đúng và link `/int` chia sẻ được.
  - Layout đọc URL bằng `usePathname()` (một context subscription của App Router nên chắc chắn re-render khi path đổi) rồi truyền cờ xuống, **không** để `useTourPlayer` tự gọi hook router: hook này được test bằng `renderToStaticMarkup` không có App Router context, mà `useRouter()` của `next/navigation` sẽ throw khi thiếu context đó.
  - `isInteractivePath()` đối chiếu **cả cấu trúc** path (4 đoạn, đoạn đầu `content`, đoạn cuối `int`) chứ không chỉ so khớp đuôi — cảnh có `sceneKey` đúng bằng `int` (`/content/{slug}/int`, 3 đoạn) không bị nhận nhầm.
  - Engine cần lệnh tường minh khi URL đổi (`enter` chụp pose để Reset quay về, `exit` khôi phục pose đó), nên có effect đồng bộ riêng với cờ `exploreActive` bảo đảm mỗi lần vào chỉ gọi `enter` MỘT lần (gọi lại sẽ chụp đè "camera cũ"). Đổi cảnh hạ cờ này; engine mới (canvas dựng lại) cũng hạ.
  - **Còn treo:** vào thẳng `/int` bằng F5 vẫn bị đưa về splash, vì layout có guard "cảnh chỉ render khi model sẵn sàng" (`router.replace('/content/{slug}')`) — giống hệt `/content/{slug}/{sceneKey}` hiện nay. Muốn deep-link sống thì phải làm màn loading cho route cảnh trước.
- Trong Explore, các ô điểm có thumbnail + tên, sắp theo `sort_order`; ô đang chọn có viền/nền cam. Chọn ô bằng chuột hoặc Enter/Space để mở nội dung và focus camera theo JSON; marker 3D vẫn chọn được. Thumbnail lấy từ nguồn Tapestry qua `thumb_url`; thiếu/lỗi ảnh dùng lens icon. Backend hiện chưa trả thumbnail, payload cũ vẫn hoạt động với icon thay thế.
- Close hoặc Escape trả về góc Explore và focus bàn phím; **Reset view** về camera interactive, **Exit 3D Mode** về camera scene. Không đưa lại hàng nút Zoom/Start/Standard/Free cũ.
- **Exit 3D Mode** dùng đúng cấu trúc nút gốc `.exitCorner` (viên kính tròn + nhãn, `position: fixed` góc trên phải): `<div.exitCorner.active> › <button.exitCorner-btn> › icon `playpen_exit_ow.svg` + `<span.exitCorner-label>`. Panel tối `.exploreControls` cũ (240px, hàng nút phụ) đã bị xoá khỏi component và stylesheet. Nút mount ở trạng thái chưa `active` rồi bật ở frame kế tiếp (double `requestAnimationFrame`) để chạy được transition `opacity 0→1` + `scale .85→1`. Khi panel điểm đang mở, `.exitCorner` bị `visibility: hidden` để nhường góc trên phải.
- Vào/thoát Explore, Reset và focus/đóng điểm dùng camera transition 1.2 giây (mặc định viewer, không phải thời lượng trong JSON). Nếu khu vực không có camera riêng, Reset bay về góc đã lưu khi vào Explore.
- Scene s3: Play hoặc skip +15 giây để thấy các model lạc đà. Đổi scene không tải lại model chính.

Tạo lại JSON từ source HTML tại máy bạn:

```sh
node scripts/extract-tapestry-tour.mjs
```

Giữ nguyên file HTML đầu vào. Script chỉ parse block JSON, không chạy JavaScript của trang. JSON đã chuẩn hóa, không sao chép các bảng index trùng lặp. Chỉ dùng dữ liệu/asset bên thứ ba này để thử, không coi là dữ liệu di sản sở hữu để phát hành.

Đây vẫn là viewer cơ bản: lens badge là quad có texture glow + số trong suốt, billboard theo camera; chưa sao chép shader gốc Tapestry. Popup mở link media; chưa có sky/fog theo nguồn. Camera chuyển cảnh bay trong 1.6 giây (instant_move đặt ngay), rồi bám thời lượng narration. Góc focus “Niches for statues” hiện khá tối trên model này; tọa độ được giữ nguyên nguồn, chưa xử lý collision. Badge số 2 ở s2 có thể bị tiêu đề che một phần; không tự dời lens_pos nguồn.

## Chế độ đi bộ (`free_explore`) — s6

`interactive_mode = "free_explore"` **không** phải "orbit tự do": nó là đi bộ dưới đất, mắt khoá ở một độ cao, bị kẹp trong hộp `explore_area` và có tường báo biên. Trong code nó tên là `walk` (chế độ `free` mới là orbit không giới hạn góc).

Xem thử không cần model: mở `preview/explore-walk-preview.html` — bản mô phỏng độc lập dựng đúng hộp OBB của s6, chạy đúng shader tường chấm và đúng vòng lặp đi bộ, có HUD hiện khoảng cách tới biên và alpha của tường.

- **Dữ liệu.** `explore_area` là một **OBB xoay**: `center` (tâm hộp), `extents` (**NỬA cạnh**, không phải cạnh — bộ kẹp dùng `±extents`, hiểu nhầm là cạnh đầy đủ sẽ ra hộp to gấp đôi), `rotation` (quaternion `[x, y, z, w]`). Bản gốc lưu cả object này dưới dạng **chuỗi JSON**; cột `interactive.explore_area` của backend là JSONB nên trả **object đã tách sẵn** — `parseExploreArea()` nhận cả hai. Có `explore_title` / `explore_description` (cột TEXT mới) để panel giới thiệu có nội dung.
- **Độ cao mắt.** Khoá ở `cam_pos[1]` của điểm tương tác (Petra s6: **4,775**). Player truyền con số này vào `enterExplore("walk", eyeHeight)` **trước** chuyến bay vào chế độ, vì lúc gọi camera còn ở pose cuối cảnh chứ chưa hạ xuống điểm xuất phát. `reset()` đưa mắt về `walkEntryEyeHeight` (độ cao GỐC), **không** lấy `entry.position.y` — pose trước khi vào ở trên cao, lấy nó làm độ cao mắt sẽ nhấc người đi bộ lên khỏi mặt đất. Có test hồi quy.
- **Vòng lặp một frame** (`updateWalk`): chuột ngẩng/cúi (kẹp `±MAX_LOOK_PITCH`) và cần gạt quay (`rotateOnWorldAxis`) → bước đi (`forward.y = 0`, tốc độ 5) → trượt trên mesh thế giới (`walk-collision`, bán kính 0.35) → kẹp OBB → **rồi mới** ép `position.y = eyeHeight` → cập nhật tường biên → `controls.target = position + hướng nhìn × 1` (hướng này còn pitch, nên nhìn lên/xuống thật). Đi vẫn nằm ngang: ngẩng không bay.
- **KHÔNG gọi `controls.update()` khi đang đi bộ.** `fit()` đặt `minDistance = bán kính model × 0.05` (Petra: ≈ 1,23) trong khi điểm neo chỉ cách **1** đơn vị ⇒ OrbitControls sẽ kéo camera mỗi frame. Vì vậy `tour-engine` bỏ hẳn `controls.update()` khi `explore.isWalking()`, và `updateWalk` tự ghi pose. Hệ quả: `walkMoved` **bắt buộc** phải có trong điều kiện vẽ của vòng lặp render (nó chỉ vẽ khi có gì đó đổi) — thiếu nó thì bấm W mà hình đứng im.
- **Nhường quyền khi đang bay vào chế độ.** Chuyến bay 1,2 giây tới `cam_pos` chạy sau khi đã vào chế độ. `updateWalk` trả `false` ngay khi `cameraController.isFlying()`, nên camera hạ xuống mượt thay vì nhảy phóc về độ cao mắt rồi trượt ngang. Bản gốc cũng vậy: `Qs(...StartFreeExplore...)` là **callback** của chuyến bay `We(...)`.
- **Tường biên** (`createExploreBoundary`): mỗi frame chỉ có **đúng một** tấm, đặt ở mặt đứng gần người dùng nhất, nghiêng theo hộp, đẩy ra ngoài mặt kẹp `0.15`. Alpha `1 − khoảng_cách / (cạnh_ngắn_nhất × 0.25)` ⇒ chỉ hiện khi tới gần. Texture là lưới **chấm trắng ấm** `rgb(255,249,237)` (không phải mảng cam đặc — quầng cam `vec3(1.0, 0.5, 0.08)` chỉ là biến thể dự phòng khi không nạp được texture), dựng tại chỗ bằng canvas thay vì tải `dot_grid.png` từ CDN. Tường trạng thái **lật** (hiện/ẩn) cũng phải báo lên engine để vẽ thêm một frame xoá vết cũ.
- **UI khi vào chế độ:** gợi ý điều khiển giữa màn hình (`ExploreTooltip` — WASD + kéo chuột, tự ẩn ở `pointerdown` đầu tiên) và panel giới thiệu bên phải (`ExploreInfoPanel`) dùng **chính** surface kính `playpenInfoParent` của panel điểm tương tác, đúng như hàm `Gs` của bản gốc bơm `explore_title`/`explore_description` vào đó rồi ẩn nhóm ảnh/video/credit. Panel **tự thu gọn** khi bấm ra ngoài hoặc bấm W/A/S/D — chỉ để đọc một lần rồi nhường màn hình (và trả chỗ cho nút Exit 3D Mode, vốn bị panel che). Dưới 769px panel mở ở trạng thái thu gọn.
- **Backend:** `interactive` thêm `explore_title`/`explore_description`. Vì `create_all(checkfirst=True)` **không bao giờ** sửa bảng đã có, `db/init_db.py` có thêm bước `_add_missing_columns()` chạy `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` cho những cột có trong ORM mà DB còn thiếu — chỉ THÊM, không xoá/đổi kiểu/siết ràng buộc.
- **Va chạm mesh.** Không dùng Rapier. `showWorld` gắn gốc GLB vào `setCollisionRoot`. Hai tia ngang (mắt và gối) dừng trước mặt `WALK_BODY_RADIUS + WALK_SKIN` rồi trượt dọc tường; xét cả mặt úp vì GLB nội thất thường úp normal ra ngoài. Không có model thì chỉ còn kẹp hộp, như trước.
- **Còn treo:** chưa có joystick ảo riêng cho cảm ứng, và chưa port `exploreMobileTooltip`.

## Nơi phát triển tiếp

- `player/useTourPlayer.ts`: điều phối narration, captions, Explore và highlight được chọn; URL scene vẫn là nguồn trạng thái scene.
- `player/useNarration.ts`: audio thật, play/pause/seek/mute, thời gian và lỗi. Không có URL thì Play bị khóa, không chạy đồng hồ giả.
- `player/useCaptions.ts`: fetch VTT, cue plain text và cue chồng nhau theo thời gian audio. Chưa hỗ trợ styling/region VTT.
- `three/model-loader.ts`: cache GLTF theo URL trong phiên engine, decoder, abort và giải phóng tài nguyên. Model clone dùng chung geometry/material; không tự dispose chúng ngoài loader.
- `three/environment.ts`: nền, ánh sáng, exposure. Thêm sky/fog/light_settings tại đây.
- `three/camera-controller.ts`: fit model, snapshot/reset, preset DB và camera perspective trong GLB. `flyToPreset(preset, zoom, duration)` bay mượt (ease-in-out cubic) giữa hai stop; `duration = 0` hoặc `instant_move` thì đặt ngay. `update(delta)` tiến tween mỗi frame — `tour-engine` gọi trong animation loop; `isFlying()` báo đang bay. `applyPreset` vẫn đặt ngay (dùng cho focus marker). Model Tự Đức hiện không có camera GLB.
  - **Trần góc cực (polar):** `OrbitControls` mặc định bị chặn `maxPolarAngle = π/2` (không cho camera xuống dưới mặt phẳng ngang của target). Preset trong `tour.json` có cảnh đặt camera **thấp hơn target** (polar > 90° — hiện 4/7 cảnh). Nếu để clamp đó bật, `controls.update()` chạy mỗi frame sẽ ép camera về đúng mặt phẳng `π/2`, khiến camera **đứng im** dù tween vẫn tiến. Vì vậy controller giữ một `polarCeiling` riêng và tự nới nó trong `allowPose()` theo pose thực tế của từng preset. **Không** hard-code clamp polar bên ngoài controller — mọi thay đổi `maxPolarAngle` phải đi qua `allowPose`. Có test hồi quy cho case này trong `tests/tour-player.test.ts`.
  - **Camera bám timeline narration:** `startTimeline(preset, narrationSeconds)` nội suy tuyến tính từ pose `start` sang pose `zoom` trong **toàn bộ thời lượng audio**; `updateTimeline(seconds)` áp pose mỗi frame, `stopTimeline()` tắt. Vì `seconds` là `currentTime` của audio nên **tua video là camera nhảy đúng vị trí tương ứng**, không chỉ tiến một chiều; pause giữ nguyên pose. Metadata đến khi đang chuyển cảnh không hủy chuyến bay: controller hòa chuyến bay vào pose narration hiện tại, tránh nhảy khi audio tự phát sớm. `flyToPreset`/`applyPreset` tắt timeline trước đó để thao tác chọn góc/focus marker không bị kéo lại. Trong Explore hoặc cảnh instant_move thì timeline tắt để người dùng tự do xoay.
  - **Quỹ đạo camera bằng GLB riêng (`scene.camera_path_url`):** thay cho cặp preset A/B, chuyển động camera của cảnh do một **file GLB chỉ chứa camera + animation clip** quyết định (`three/camera-path.ts`). File này vài chục KB nên sửa camera không phải export lại model ~100 MB và không đổi version object trên CDN. `sample(seconds)` đặt `action.time = seconds` rồi `mixer.update(0)` — clip được **đánh giá** tại thời điểm đó chứ không tích luỹ, nên seek/pause/tua đều đúng; `tour-engine` gọi nó mỗi frame bằng `playbackClock` giống `updateTimeline`, nên camera bám audio ở 60fps chứ không giật theo `timeupdate`. Điểm ngắm: ưu tiên node `CAM_Target` trong file; không có thì bắn một tia từ camera vào model lấy đúng chỗ nó nhìn (một lần, rồi cache khoảng cách), cuối cùng mới tới tâm hộp bao model — không bao giờ để `target` cách camera 1 m. **Nhường quyền:** đang bay chuyển cảnh thì path không ghi pose (hai nguồn cùng ghi là giật), và mọi lệnh đặt góc tường minh (`applyCameraPreset`/`flyCameraPreset`/`useGLBCamera`) hoặc vào Explore đều `stopCameraPath()`; thoát Explore nạp lại và `resumeCameraPath()` bám **đúng thời điểm audio đang phát**, không tua về đầu clip. Thứ tự ưu tiên góc mở đầu: `path_url` → preset DB → camera nướng trong model → `fit()`. Có test hồi quy `tests/camera-path.test.ts`.
  - **Định dạng file path:** node camera phải nằm trong clip (tên node nào cũng được — engine tự chọn camera mà clip điều khiển, hoặc camera phối cảnh đầu tiên). Nên đặt thêm một Empty tên `CAM_Target` và animate nó song song để quyết định chính xác tâm quay; không có thì engine tự suy. Clip dài/ngắn hơn audio đều an toàn: `sample()` kẹp vào `[0, duration]`, audio dài hơn thì camera đứng ở frame cuối.
  - **Đồng hồ phát nội bộ:** `tour-engine` tự tiến `playbackClock` mỗi frame khi audio đang chạy (`setPlaybackTime(seconds, playing)`), thay vì bám thẳng `currentTime` của React (chỉ cập nhật theo `timeupdate` ~4Hz). Nhờ vậy camera và scene-highlight chạy mượt 60fps và vẫn đồng bộ đúng khi seek.
  - **Hiệu năng đường chạy mỗi frame (quan trọng):** `applyPose` là đường nóng nhất của chuyển động camera, phải giữ thật rẻ:
    - Chỉ `copy` position/target + `lookAt`; **không** gọi `controls.update()`, **không** gọi `updateProjectionMatrix()` (fov giữa hai pose của một cảnh không đổi nên ma trận chiếu không cần dựng lại).
    - `allowPose` chỉ nới `maxDistance/minDistance/maxPolarAngle` — đều là so sánh số, không cấp phát.
    - **Không cấp phát `Vector3` mỗi frame.** Dùng các vector tạm `scratch` / `scratchTarget` / `scratchOffset`. Mỗi mục đích phải có vector **riêng**: nếu `allowPose` dùng chung vector với tham số `position` đang truyền vào thì nó ghi đè chính giá trị cần áp (aliasing) và camera dừng sai toạ độ. Có test hồi quy "không có aliasing vector tạm".
    - Khi controller tự ghi pose (`drivingPose`), `tour-engine` **bỏ hẳn** `controls.update()` trong frame đó — nó không có gì để tính mà lại rất nặng (dựng lại spherical + `lookAt`). Chỉ gọi `syncControls()` **một lần** khi kết thúc chuyến bay / khi timeline chốt pose cuối.
    - `updateTimeline` có cờ `settled`: tới đích rồi thì thôi áp pose mỗi frame, nhưng **tự bật lại khi thời gian lùi về trong đoạn bay** (nếu không, tua ngược sẽ không kéo camera về).
    - Đo được trong 60 frame bay: `updateProjectionMatrix = 0`, `controls.update = 0` (do `drivingPose`), `lookAt = 60`.
- `three/explore-controller.ts`: ba chế độ — `standard` (orbit chặn ở mặt phẳng ngang), `free` (orbit tự do), `walk` (đi bộ dưới đất, xem mục **Chế độ đi bộ**). Reset về góc lúc vào và exit trả lại góc trước đó.
- `three/explore-area.ts`: OBB `explore_area` — `parseExploreArea` (nhận cả chuỗi JSON của bản gốc lẫn object của cột JSONB), `clampPointToExploreArea` (kẹp vào hộp xoay, `±extents` = **nửa cạnh**), `createExploreBoundary` (tấm tường chấm chỉ hiện khi tới gần). Hằng số port nguyên từ bundle gốc: `WALL_OFFSET = 0.15`, `WALL_FADE_RATIO = 0.25`, `WALL_TILE_SCALE = 2`.
- `three/walk-controls.ts`: WASD đi. Chuột (kéo hoặc pointer-lock) chỉ nhìn: `movementX` quay, `movementY` ngẩng/cúi, `LOOK_RAD_PER_PIXEL = 0.002`. Cần gạt mobile vẫn dọc = tiến/lùi, ngang = quay, vùng chết `INPUT_DEAD_ZONE = 0.15`. `blur` xoá phím để không kẹt khi đổi tab.
- `three/interactive-highlights.ts`: Group tại `lens_pos`, mesh `lens_badge` ở local zero; quad 0.1 × 0.1 gồm glow (vòng chính đường kính khoảng 0.05), nhân `lens_scale`. Số theo `sort_order`, MeshBasicMaterial không chịu ánh sáng, NormalBlending, depthTest/depthWrite=false. Billboard mỗi frame; raycast bỏ góc quad trong suốt, chọn đúng ID và callback. Texture/material được dispose khi thay điểm; geometry chung được dispose cùng engine. Khi focus sau orbit, controller xóa quán tính damping nhưng giữ đúng pose đích JSON.
  - **Panel mở ⇒ ẨN TOÀN BỘ lens badge (không chỉ badge vừa bấm):** `select(id)` ghi `selectedId` rồi gọi `refreshTargets()` — hàm này là **nguồn duy nhất** ghi `targetScales`: `selectedId !== null` ⇒ **mọi** badge về `0`, ngược lại thì badge đang hover ⇒ `HOVER_SCALE = 1.12`, còn lại ⇒ tỉ lệ gốc. Vì `update()` đã lerp `marker.scale` về `targetScales` mỗi frame, việc thu nhỏ/phình lại tự động thành animation, không cần code riêng. `hitTest` **chặn raycast hẳn** khi panel đang mở (mọi badge đều đang teo), và `hover()` **bỏ qua** luôn thay vì gọi `setHovered(null)`: nhả hover lúc này sẽ đẩy `onHoverTarget(null)` và camera bay ngược về pose cũ ngay sau cú bấm. `select()` ở nhánh chọn **cố ý không** gọi `setHovered(null)` vì cùng lý do; ở nhánh bỏ chọn thì xoá `hoveredId` + trả texture thường qua `applyHoverTextures(null)` (không đụng camera) — nếu không, badge vừa bấm sẽ mọc lại quá khổ `1.12` kèm texture hover trong khi con trỏ đã ở chỗ khác.
  - **`update()` trả về `boolean` — còn animation thì vòng render phải vẽ tiếp:** vòng lặp trong `tour-engine` chỉ vẽ khi có gì đó đổi (`cameraDriven || cameraChanged || highlightsChanged || needsRender`), nên animation thu nhỏ sẽ đứng hình sau frame đầu nếu không báo lại. `update()` trả `true` khi còn badge có `scale` cách đích > `SCALE_EPSILON_SQ = 1e-6`, và `tour-engine` đưa cờ này vào điều kiện vẽ. Vì `update()` phải chạy mỗi frame mới biết được, nó được gọi **ngoài** khối `if` (rẻ: chỉ vài marker).
  - **Hover badge ⇒ camera bay tới đứng trước badge (camera-controller):** `setHovered()` phát `DollyTarget { point, approach, minDistance }` ra `onHoverTarget`; `tour-engine` nối thẳng vào `cameraController.setDollyTarget()`. Vào badge: controller dựng pose đích bằng trục ngang của badge so với camera (giữ hướng nằm-ngoài-màn-hình, `setY(0)`) rồi nghiêng lên `rise = 0.3` (`atan` so với phương ngang) để ống kính không tụt xuống dưới mặt đất — đây là fix cho lỗi "hover thì camera lùi ra xa / bị địa hình che". Target = chính badge nên badge nằm giữa màn hình; camera `lookAt` badge nên hướng lệch ~0°. Khoảng cách đích đúng bằng `khoảng cách lúc hover × approach` (`HOVER_APPROACH = 0.3` ⇒ lại gần 3,3 lần), sàn `HOVER_MIN_DISTANCE = 0.6` chống xuyên model. Rời badge: bay về **"camera cũ" = pose đã chụp lúc BẮT ĐẦU hover** (`hoverStart`), đúng cùng pattern `entry`/`exit` của explore-controller (nút "Dive Deeper": vào thì lưu camera, ra thì khôi phục có animation). Chuyến bay dùng `easeInOutCubic` 0.9 giây. Vào hover cũng `timeline = null` để timeline không ghi đè pose mỗi frame.
  - **Hover bắt đầu GIỮA chuyến bay chuyển cảnh (đã dính):** `setDollyTarget` chỉ tắt `timeline` mà quên `flight`, nên nếu người dùng hover trong 1,2–1,6 giây đầu của deep live thì `hoverStart = snapshot()` chụp phải một điểm **giữa đường** của chuyến bay. Rời badge ⇒ camera dừng lơ lửng giữa không trung thay vì về góc mặc định của deep live. Đồng thời `update()` (flight) và `updateDolly()` cùng ghi pose mỗi frame, và `syncControls()` cuối chuyến bay bắn vào giữa chuyến hover. Fix: `captureReturnPose()` — nếu có `flight` thì lấy **ĐÍCH** của chuyến bay (`flight.toPosition/toTarget/toUp/toFov`) làm "camera cũ" rồi hủy chuyến bay (`flight = null` + `syncControls()`), để đúng một nguồn ghi pose. Có test hồi quy "hover bắt đầu GIỮA chuyến bay chuyển cảnh".
  - **Thứ tự `writer` trong log phải theo thứ tự áp pose:** trong một frame engine gọi `update()` (flight) → `updateDolly()` (dolly) → `updateTimeline()` (timeline), nên nguồn ghi **cuối cùng** mới là cái đang điều khiển camera. Log cũ xét `cameraFlying` trước nên báo sai. Có thêm cảnh báo `conflict` cho cặp `flight` + `dolly` (cặp này giờ là bất khả thi — nếu thấy là chuyến bay chưa nhường hover).
  - **Khoảng cách dí gần phải NEO vào pose gốc của chuỗi hover (đã dính — "hover 2 badge liên tiếp thì cộng dồn zoom, mất badge"):** vì `approach` là **tỉ lệ**, nếu đo `distance = camera.position.distanceTo(badge)` từ vị trí camera **hiện tại** thì mỗi lần hover tiếp theo lại nhân thêm `approach` (chuỗi hover ⇒ `approachⁿ`) và camera chui hẳn vào trong model. Tệ hơn, `hoverStart` cũng bị ghi đè mỗi lần vào badge, nên "camera cũ" trôi dần theo từng lần hover chứ không về góc gốc. Fix: cờ `chainActive` — chỉ chụp `hoverStart` **một lần** cho cả chuỗi, và `zoomIntoBadge` đo khoảng cách từ `hoverStart.position` (neo) chứ không từ `camera.position`. Chuỗi chỉ kết thúc khi **chuyến bay VỀ** chạy xong (dolly có cờ `returning`), khi người dùng kéo chuột (`syncPose`), hoặc khi `restore`/`clearDollyTarget`/`releaseDolly` được gọi. Có test hồi quy "hover liên tiếp nhiều badge".
  - **Mặt phẳng cắt gần phải nhỏ hơn khoảng cách hover (đã dính — badge "biến mất" khi dí sát):** `fit()` đặt `camera.near = sphere.radius / 1000`; model Petra có bán kính ~24.618 ⇒ `near ≈ 24,6`, **lớn hơn cả khoảng cách hover (~11)** ⇒ cả quad badge (billboard, `depthTest: false` nên không bị che, nhưng vẫn bị xén theo `near`) biến mất khỏi màn hình. `far = distance + radius * 100` thì rộng vô ích vì không có skybox (`scene.background` chỉ là màu phẳng). Fix: `near = radius / 20000` (~1,23 với Petra) và `far = distance + radius * 2`. Thêm sàn cứng trong `zoomIntoBadge`: `floor = max(target.minDistance, camera.near * 2)` ⇒ dù `approach` có nhỏ tới đâu, badge cũng không bao giờ lọt vào trong `near`. Có test hồi quy "sàn khoảng cách hover không để badge lọt vào trong mặt phẳng cắt gần".
  - **Thao tác chuột luôn thắng:** engine gọi `cameraController.attachPointerListeners(renderer.domElement)` (nghe `pointerdown` ở capture + `pointerup`/`pointercancel` trên `window`) để biết chuột đang kéo; `syncPose()` (gọi mỗi frame sau `controls.update()`) hủy chuyến hover ngay khi người dùng kéo chuột, chốt pose hiện tại làm `home` mới và gọi `syncControls()` để gieo lại trạng thái nội bộ OrbitControls — thiếu bước này `controls.update()` sẽ tính từ spherical cũ và kéo camera giật về pose trước khi hover.
  - **Bẫy vector tạm (đã dính):** pose đích của chuyến hover **không được** là `scratch`. `updateDolly` dùng `scratch.copy(fromPosition).lerp(toPosition, k)`; nếu `toPosition` alias `scratch` thì mỗi frame nó lerp về chính nó ⇒ camera đứng im hoặc bay ra xa. Pose đích phải là `new THREE.Vector3()` riêng.
  - **Chống dao động hover (đã dính — "giật giật bay xa ra"):** camera bay vào làm badge trượt khỏi con trỏ ⇒ raycast trượt ⇒ hover mất ⇒ camera bay về ⇒ badge lại về dưới con trỏ ⇒ bay vào… lặp vô tận (đo được hover lật 14 lần và camera kẹt giữa đường). `tour-engine.onPointerMove` chặn bằng `shouldEvaluateHover()`: (1) bỏ qua khi `cameraController.isApproaching()` (đang trên đường bay TỚI badge — badge đang trượt nên raycast không đáng tin), (2) chỉ đánh giá lại khi con trỏ di chuyển ≥ `HOVER_POINTER_EPSILON = 0.02` NDC, để rung chuột vài pixel không đổi trạng thái hover. Chuyến bay VỀ không bị chặn để người dùng còn hover lại được.
  - **`cameraChanged` phải tính cả `dollyMoved`:** `const cameraChanged = cameraDriven ? false : controls.update();` — nếu chỉ loại trừ `cameraFlying || timelineMoved` thì `controls.update()` vẫn chạy chồng lên chuyến hover mỗi frame.
  - **Sàn `minDistance` phải suy từ pose tác giả, KHÔNG từ bán kính model (đã dính — "hover xong camera bay ra xa"):** OrbitControls có bất biến `minDistance ≤ |camera−target| ≤ maxDistance`; vi phạm là nó kéo camera tới đúng biên ngay frame sau. `fit()` đặt `minDistance = sphere.radius * 0.05`, nhưng model Petra có bán kính rất lớn (gồm địa hình xa, ~25.000) trong khi pose tác giả chỉ ở 28–78 ⇒ sàn ~1.230, gấp ~44 lần pose. Trong lúc bay, `allowPose` tạm hạ sàn nên không thấy; vừa `DONE` là `restoreMinDistance()` khôi phục sàn ⇒ camera vọt ra xa. Fix: `noteAuthoredDistance()` (gọi trong `applyPreset`/`flyToPreset`/`startTimeline`) hạ `fitMinDistance` xuống `nửa khoảng cách pose gần nhất`, và `restoreMinDistance()` luôn kẹp `floor = Math.min(fitMinDistance, khoảng cách hiện tại)`. Đo được: sàn 2165 → 14.14, camera đứng yên 60 frame (bước 0.00).
  - `enterExplore` gọi `adoptCurrentPose()` trước khi vào để góc "về" của `resetExplore`/`exitExplore` là chỗ người dùng đang đứng; `resetExplore`, `exitExplore`, `setInteractiveHighlights` và `useTourPlayer` (trước khi đổi cảnh) gọi `clearDollyTarget()`/`releaseHighlightDolly()` để không giữ chuyến hover qua cảnh mới.
- `three/scene-highlights.ts`: GLB phụ, transform, hiện theo `[startSeconds,endSeconds)` (end null không tắt) và animation `rotate`/GLB clips `LoopRepeat` theo timeline; clone skeleton riêng để không chia sẻ bones.
- `components/ExploreControls.tsx`, `HighlightPanel.tsx`: panel điểm tương tác dựng theo đúng cấu trúc **và CSS** của panel gốc (`playpenInfoParent`):

  ```
  playpenInfoParent                    ← kính: gradient + blur(24px), radius 12%/50%
  ├─ .infoCollapse        (2 icon in/out, NẰM NGOÀI panel ở left:-48px)
  ├─ .hotspotPopupClose   (viên kính tròn 40px, top:20px left:54px, icon_close.svg)
  ├─ .playpenInfo-Title
  ├─ .infoInner           ← vùng CUỘN, max-height: calc(100vh - 160px), scrollbar 3px
  │  ├─ .infoImgGroup     (icon mở rộng chỉ hiện khi hover, ảnh tối đi brightness .6)
  │  ├─ .playpenInfo-Vid  (max-height 35vh, ::cue ẩn caption gốc của trình duyệt)
  │  ├─ .infoProgressBar  (track = .infoProgressFilled bấm để tua; fill trượt lên nhờ margin-bottom:-4px)
  │  ├─ audio
  │  ├─ .infoDescGroup    (.playpenInfo-Desc clamp 7 dòng + bung khi hover; credit 8px italic phải)
  │  └─ .infoDescButtons  (Read More / Read Less)
  └─ .infoTracker         ← absolute left:19px right:0 bottom:15px, NGOÀI vùng cuộn
  ```

  Bẫy đã dính, dễ tái phạm:
  - **`styles.visited` là class không tồn tại.** CSS chỉ có `.orbTracker-circle.visited`, component lại dùng `styles.visited` ⇒ CSS Module trả `undefined`, className thành chuỗi `"undefined"` và **chấm đã khám phá không bao giờ đổi màu**. Đã đổi thành `.orbTracker-circle.orbVisited`.
  - **Không được đặt `background-color` đặc cho `.hotspotPopup.playpenInfoParent`.** Bản cũ đặt `rgba(28,27,26,.72)`, phủ mất gradient + `backdrop-filter` của `.playpenInfoParent` ⇒ panel mất hiệu ứng kính.
  - **Độ ưu tiên:** `.hotspotPopup h2` / `.hotspotPopup p` / `.hotspotPopupMedia` (0,1,1) **thắng** `.playpenInfo-Title` / `.playpenInfo-Desc` (0,1,0). Nên `.infoInner .playpenInfo-Desc` và `.hotspotPopup.playpenInfoParent h2` phải nêu lại giá trị gốc; `.hotspotPopupMedia` phải nêu lại cả `max-height`/`margin`/`object-fit` nếu không sẽ dính `max-height:160px` của khối cũ.
  - **`display: flex` đè `[hidden]` của UA** — `.infoInner` và `.hotspotPopupClose` đều cần rule `[hidden] { display: none; }` riêng.
  - **Icon mở rộng neo giữa ảnh** nhờ `position: absolute` không kèm offset, mà muốn vậy thì tổ tiên gần nhất phải là flex-center (`.infoImageButton`).
  - `.playpenInfo-Desc:hover` của bản gốc bung clamp; nút Read More / Read Less là đường dự phòng cho bàn phím và cảm ứng — bản gốc ẩn hẳn nhóm nút (`#playpenInfo-DescButtonGroup { display: none !important }`), ở đây **cố ý giữ lại**.

## Nối dữ liệu thật

Engine sẵn sàng lấy từ `useHeritageTour().engine`; không truy cập renderer qua DOM/global. API chính:

```ts
engine?.applyCameraPreset(scene.camera); // start; tham số thứ hai true để dùng zoom
engine?.useGLBCamera("Camera_Main"); // false nếu không có camera perspective này
engine?.setInteractiveHighlights(interactive.highlights);
engine?.setSceneHighlights(timedHighlights); // Promise; caller phải xử lý lỗi tải
engine?.setPlaybackTime(seconds);
```

Trong viewer, truyền URL narration/VTT **đã được adapter chuẩn hóa**:

```ts
const player = useTourPlayer({ narrationUrl, captionsUrl });
```

Payload `HeritageScene` hiện chưa có narration/VTT riêng hoặc thời điểm scene highlight. Không lấy `voice_clips[0]` làm narration, không tự đoán thời gian. Bản đang chạy chưa tự áp camera/highlight từ demo vì tọa độ demo không khớp GLB thật. Khi nối DB, reset/thay highlights theo scene tại `useTourPlayer`, xử lý Promise và chỉ áp preset sau khi xác nhận cùng hệ tọa độ/model.

Asset bên ngoài cần CORS hoặc proxy/rewrite phù hợp (rewrite hiện tại chỉ dành cho model Tự Đức). Không tự proxy mọi URL.

Chạy `npm run lint`, `npx tsc --noEmit --incremental false`, `npm test` từ `apps/frontend`.

## Optional scene water

The frontend supports Story scenes supplying `water: { position: [x,y,z], size: [width,depth], color?: "#RRGGBB" }`. Coordinates use the active model's world space. The DB/API integration is deferred. Missing/null water normally disables the surface; while the frontend rollout is active, `lib/scene-water.ts` adds a default only for `cau-rong` using the verified `CauRong_duoi_gach.glb` exterior asset. Explicit water objects override that default. Editor draft null always turns the preview off. Remove this temporary default when DB configuration becomes authoritative.

`three/water.ts` creates one horizontal mesh with a generated repeating normal map and environment lighting. It loads no extra assets and performs no reflection render passes. The player and scene editor apply water when changing scenes. A dry scene releases its mesh, material and texture. Animated ripples request at most 24 frames per second when otherwise idle and respect hidden tabs and reduced motion. Engine disposal also releases water resources. This setting is independent of Metaverse configuration.

The Cầu Rồng default uses `effect: "fft"`, which lazily loads `three/fft-water.ts` and Water Free's unmodified CPU OceanCascade/FFT/spectrum modules. Its WebGL physical material adapter provides displacement, sampled surface normals, crest foam and the tour's existing environment/lighting. It is not the upstream WebGPU/TSL shader and does not add screen-space refraction or planar reflections. No second renderer/canvas, duplicate model, or extra reflection pass is created. Balanced uses two 64×64 FFT grids at 24 simulation steps/s and interpolates display fields at a 45 Hz render ceiling; Economy uses 32×32 at 15 simulation steps/s and a 30 Hz render ceiling. These are work limits, not guaranteed achieved frame rates. Interpolation reuses CPU buffers and the same four GPU textures; a large seek resynchronizes the endpoints instead of computing a backlog. Float-linear filtering uses hardware when available and a shader bilinear fallback otherwise, preventing blocky Nearest-only sampling. Geometry stays bounded at 160×112 subdivisions, with the vertex grid focused around the camera and its outer footprint fixed. Foam uses compressed crest density, flowing two-scale noise, derivative-softened edges and distance fading, rather than directly clamping the unbounded Jacobian mask into white patches. Distant normals are softened to reduce specular shimmer. Moving/recoloring water reuses FFT resources; stale asynchronous loads cannot add water after a dry-scene switch or tour disposal.

Model placement was checked from the public GLB JSON metadata, including node transforms: pier base Y≈0; road minimum Y≈161.64; bridge X≈−2519..3062. The temporary water preset uses position `[270,0,0]`, extent `[6500,12000]`, model unit scale 10, gentle river strength 0.65 and foam 0.35. These are authored model coordinates, not a surveyed river level, and still require visual QA. The normal scene entry is `/content/cau-rong/s0`; the development editor is `/content/cau-rong/s0?dev=scene`. FFT drafts additionally support River/Storm, 0–3× strength, foam 0–1 and preserve these values in localStorage/exported JSON. Light and time of day follow the scene sky preset; the standalone Water Lab keeps its separate day/sunset/night controls.

Current workflow is frontend preview first; the migration remains unapplied. To preview, open an existing Story scene in development with `?dev=scene`. In the inspector, use **Mặt nước → Bật mặt nước**, then adjust X/Y/Z, width, depth and color. These edits apply immediately inside the editor; **Lưu nháp** stores them per scene in localStorage, and **Xuất JSON** includes the water configuration for later use. They do not call an admin write API or require the API to supply a `water` field. Exiting the editor restores the API's settings. The initial 100×100 surface at the origin is an editing starting point, not surveyed river geometry. The bundled `/content/tapestry-test/s1?dev=scene` fixture can open without a backend, but it is not the Cầu Rồng model.
