"use client";

import type { Ref } from "react";
import { CloseOutlined } from "@ant-design/icons";
import { BotAvatar } from "bot-avatars";
import styles from "@/features/chat/chat-overlay.module.css";

export function MilaAvatar() {
  return (
    <span className={styles.avatar} aria-hidden="true">
      <BotAvatar type="star" face="mouth" size={30} interactive={false} />
    </span>
  );
}

interface ChatToggleButtonProps {
  panelId: string;
  open: boolean;
  bouncing?: boolean;
  online: boolean;
  question?: string | null;
  onClick: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}

export function ChatToggleButton({ panelId, open, bouncing = false, online, question, onClick, buttonRef }: ChatToggleButtonProps) {
  const invitation = !open && online ? question : null;
  return (
    <button ref={buttonRef} className={styles.toggle} type="button" onClick={onClick}
      title={invitation ?? "Bấm để mở trợ lý AI"}
      data-chat-trigger data-open={open} data-bounce={bouncing && !open} data-has-question={Boolean(invitation)}
      aria-label={open ? "Close heritage AI assistant" : invitation ? `Mở trợ lý AI: ${invitation}` : "Open heritage AI assistant"}
      aria-controls={panelId} aria-expanded={open} aria-hidden={open} tabIndex={open ? -1 : 0}>
      {invitation && <span className={styles.triggerAlert}>
        <span className={styles.triggerAlertHeader}><span aria-hidden="true">✦</span> Gợi ý khám phá</span>
        <span className={styles.triggerQuestion}>{invitation}</span>
      </span>}
      <span className={styles.triggerBot}><MilaAvatar /></span>
      <span className={styles.triggerLabel}>Ask AI</span>
      <span className={styles.triggerClose} aria-hidden="true"><CloseOutlined /></span>
      <span className={`${styles.triggerStatus} ${!online ? styles.statusOffline : ""}`}
        role="img" aria-label={online ? "Online" : "Offline"} />
    </button>
  );
}
