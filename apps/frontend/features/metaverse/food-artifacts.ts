import type { HeritageInteractiveHighlight } from "@/types/heritage";

export type MetaverseArtifactHighlight = HeritageInteractiveHighlight & { source_url?: string };

// Summaries of the individual exhibit labels read in the museum's Galerio room.
// Original GLB group names were checked against AmThuc-Hue.glb, not inferred from titles.
const SOURCE_URL = "https://galerio.io/vi/space/684078d3d9df9431422ce388";
const API_PLACEHOLDER = "Hiện vật trưng bày trong không gian Ẩm Thực Cung Đình Huế. Thông tin chi tiết đang được cập nhật.";
const DESCRIPTIONS = new Map<string, string>([
  ["HIEN_VAT_01_Bộ tìm bát giác chân cao  trang trí viên long thời Thiệu Trị (1841- 1847)",
    "Đồ đựng thức ăn thời Thiệu Trị (1841–1847), gồm nắp, thân và đĩa lót. Bộ tìm bằng sứ men trắng vẽ lam, trang trí viên long và hồi văn lá đề, có hiệu đề Thiệu Trị niên tạo."],
  ["HIEN_VAT_02_Tô sứ thời Thiệu Trị",
    "Tô dùng trong sinh hoạt cung đình triều Nguyễn. Sứ men trắng vẽ lam, trang trí hai rồng tranh châu; dưới đáy mang hiệu đề Thiệu Trị niên chế."],
  ["HIEN_VAT_03_Tô sứ ký kiểu thời Minh Mạng",
    "Tô sứ men trắng vẽ lam, trang trí hai rồng chầu mặt trời. Hiệu đề gồm Minh Mạng niên tạo và chữ Nhật. Đây là đồ sứ ký kiểu, được đặt làm theo yêu cầu về hình dáng, họa tiết và hiệu đề."],
  ["HIEN_VAT_04_Bộ khay dĩa hình tròn",
    "Bộ đĩa dùng bày bánh mứt, gồm một đĩa bát giác và tám đĩa hình thang ghép thành đóa hoa. Đĩa sứ men trắng vẽ lam, trang trí bướm và hoa lá, đặt trong hộp gỗ tròn có nắp sơn son thếp vàng."],
  ["HIEN_VAT_05_Cù lao bạc",
    "Dụng cụ bằng bạc dùng nấu và giữ nóng nước. Bên trong có ống chứa than, phía trên có quai xách hình chữ U. Dòng chữ Hán trên hiện vật ghi tổng trọng lượng bạc là 14 lượng, 2 tiền, 1 phân."],
  ["HIEN_VAT_06_Tô sứ thời Tự Đức trang trí đề tài long phụng",
    "Tô dùng trong yến tiệc cung đình triều Nguyễn. Sứ men trắng vẽ lam, trang trí rồng và phượng chầu mặt nguyệt, kết hợp mây và sóng nước. Dưới đáy có hiệu đề chữ Nhật."],
  // Exhibit 07 has not had its individual label verified; keep the API's text.
  ["HIEN_VAT_08_Tô sứ thời Tự Đức trang trí đề tài long hí thủy",
    "Tô sứ men trắng vẽ lam dùng trong yến tiệc cung đình. Theo phần mô tả của triển lãm, hoa văn là long lân hí thủy; dưới đáy có hiệu đề chữ Nhật. Tiêu đề triển lãm gọi hiện vật là tô trang trí long hí thủy."],
  ["HIEN_VAT_09_Bếp lò đồng",
    "Bếp thân tròn, ba chân, phía dưới có cửa lò. Gờ miệng gắn ba hình rồng, hai quai mang hình hổ ngậm vòng; thân trang trí hổ phù, hoa lá và hồi văn."],
  ["HIEN_VAT_10_Tìm trang trí long hí thủy trên nền văn quy giáp",
    "Đồ đựng thức ăn trong yến tiệc hoàng cung. Tìm bằng sứ men trắng vẽ lam, trang trí rồng chơi trong nước trên nền văn cẩm quy, có hiệu đề viên long."],
]);

export function resolveFoodArtifact(
  heritageSlug: string,
  point: HeritageInteractiveHighlight,
): MetaverseArtifactHighlight {
  if (heritageSlug !== "am-thuc-hue") return point;
  const text = point.popup_text?.trim();
  if (text && text !== API_PLACEHOLDER) return point;
  const description = DESCRIPTIONS.get(point.mesh_name?.trim() ?? "");
  return description ? { ...point, popup_text: description, source_url: SOURCE_URL } : point;
}
