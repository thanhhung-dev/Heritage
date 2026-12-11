"use client";

import HeritageViewer from "./HeritageViewer";

export default function SceneSurface({ interactiveRoute }: { interactiveRoute: boolean }) {
  return <HeritageViewer interactiveRoute={interactiveRoute} />;
}
