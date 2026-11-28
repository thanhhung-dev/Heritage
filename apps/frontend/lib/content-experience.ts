import type { TourContent } from "@/lib/heritage";

type ContentExperience = {
  kind: "story" | "metaverse" | "empty";
  modelUrl: string | null;
};

/** Classify content from the API, independently of Story scene availability. */
export function resolveContentExperience(tour: TourContent): ContentExperience {
  const { heritage, overview, scenes } = tour.payload;
  if (heritage.experience_type === "metaverse") {
    return { kind: "metaverse", modelUrl: heritage.metaverse_model_url?.trim() || null };
  }
  if (overview || scenes.length > 0) {
    return { kind: "story", modelUrl: tour.modelUrl };
  }
  if (!heritage.experience_type) {
    throw new Error("Dữ liệu trải nghiệm chưa được cập nhật. Vui lòng thử lại sau.");
  }
  return { kind: "empty", modelUrl: null };
}
