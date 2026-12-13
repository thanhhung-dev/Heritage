"use client";

import { useEffect, useRef } from "react";
import HighlightPanel from "@/features/tour/components/HighlightPanel";
import type { HeritageInteractiveHighlight } from "@/types/heritage";
import ArtifactModelViewer from "@/features/metaverse/ArtifactModelViewer";
import type { TourEngine } from "@/features/tour/three/tour-engine";
import styles from "@/features/metaverse/artifact-model-viewer.module.css";

export default function ArtifactDialog({ point, engine, sourceUrl, onClose }: {
  engine: TourEngine;
  sourceUrl?: string;
  point: HeritageInteractiveHighlight;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog ref={ref} className={styles.dialog} aria-label={point.popup_title || "Thông tin hiện vật"}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <div className={styles.layout}>
        <div className={styles.modelPane}>
          <ArtifactModelViewer engine={engine} highlight={point} />
        </div>
        <HighlightPanel highlight={point} variant="artifact" sourceUrl={sourceUrl}
          onClose={onClose} showCloseButton />
      </div>
    </dialog>
  );
}
