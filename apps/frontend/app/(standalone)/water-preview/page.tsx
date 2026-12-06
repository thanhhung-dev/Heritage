import type { Metadata } from "next";
import WaterPreview from "@/features/water-preview/WaterPreview";

export const metadata: Metadata = {
  title: "Water Lab · HeritageGraph",
  description: "Xem thử mặt nước và cân bằng chất lượng với hiệu năng trước khi tích hợp vào tour.",
};

export default function WaterPreviewPage() {
  return <WaterPreview />;
}
