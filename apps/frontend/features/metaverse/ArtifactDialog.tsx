"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import type { HeritageInteractiveHighlight } from "@/types/heritage";
import styles from "@/features/metaverse/metaverse.module.css";

const safeUrl = (url: string | null | undefined) =>
  url && /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : undefined;

export default function ArtifactDialog({ point, onClose }: {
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
  const media = safeUrl(point.media_url);
  const audio = safeUrl(point.audio_url);
  const kind = point.media_type?.toLowerCase() ?? "";
  const extension = media?.split(/[?#]/)[0].split(".").pop()?.toLowerCase();
  const video = kind.startsWith("video") || ["mp4", "webm", "mov"].includes(extension ?? "");
  const image = kind.startsWith("image") || ["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(extension ?? "");

  return (
    <dialog ref={ref} className={styles.artifactDialog} aria-labelledby="artifact-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      <header className={styles.artifactHeader}>
        <h2 id="artifact-title">{point.popup_title || "Thông tin hiện vật"}</h2>
        <button type="button" className={styles.button} onClick={onClose} autoFocus aria-label="Đóng thông tin hiện vật">Đóng</button>
      </header>
      {media && video && <video className={styles.artifactMedia} src={media} controls playsInline preload="metadata" />}
      {media && image && <Image className={styles.artifactMedia} src={media} width={960} height={640} unoptimized alt={point.media_alt || point.popup_title || "Hiện vật"} />}
      {point.media_credit && <p className={styles.credit}>{point.media_credit}</p>}
      <p className={styles.artifactText}>{point.popup_text || "Thông tin hiện vật đang được cập nhật."}</p>
      {audio && <audio className={styles.artifactAudio} src={audio} controls preload="none" />}
    </dialog>
  );
}
