"use client";

import { useState } from "react";
import type { Source } from "@/features/chat/types";
import { safeSourceUrl } from "@/lib/safe-source-url";
import styles from "@/features/chat/chat-overlay.module.css";

function SourceLink({ url, source, iconOnly }: { url: string; source: Source; iconOnly: boolean }) {
  const [iconFailed, setIconFailed] = useState(false);
  const website = new URL(url);
  const hostname = website.hostname.replace(/^www\./, "");
  const title = source.doc?.trim() || source.heading?.trim() || hostname;
  const label = `${title} — ${hostname}${source.source_type === "web" ? " — Nguồn web chưa được thẩm định" : ""}`;

  return (
    <a
      className={`${styles.sourceLink} ${iconOnly ? styles.sourceLinkIconOnly : ""}`}
      title={label}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} (mở trong tab mới)`}
    >
      <span className={styles.sourceIcon} aria-hidden="true">
        <span className={styles.sourceInitial}>
          {hostname.charAt(0).toUpperCase()}
        </span>
        {!iconFailed && (
          // Favicons come directly from the cited website and need no image optimization.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.sourceFavicon}
            src={`${website.origin}/favicon.ico`}
            alt=""
            width={14}
            height={14}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setIconFailed(true)}
          />
        )}
      </span>
      {!iconOnly && <span className={styles.sourceTitle}>{title}</span>}
    </a>
  );
}

export function ChatSourceLinks({
  sources = [],
  iconOnly = false,
}: {
  sources?: readonly Source[];
  iconOnly?: boolean;
}) {
  const urls = new Set<string>();
  const links = sources.flatMap((source) => {
    const url = safeSourceUrl(source.url);
    if (!url || urls.has(url)) return [];
    urls.add(url);
    return [{ url, source }];
  });

  if (!links.length) return null;
  return (
    <span
      className={styles.sourceLinks}
      role="group"
      aria-label="Nguồn của câu trả lời"
    >
      {links.map(({ url, source }) => (
        <SourceLink key={url} url={url} source={source} iconOnly={iconOnly} />
      ))}
    </span>
  );
}
