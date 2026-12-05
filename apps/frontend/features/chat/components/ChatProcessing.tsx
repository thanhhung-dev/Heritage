"use client";

import { DownOutlined } from "@ant-design/icons";
import type { ChatProgressStage } from "@/services/chatService";
import styles from "@/features/chat/components/ChatProcessing.module.css";

interface ChatProcessingProps {
  question: string;
  stage: ChatProgressStage;
}

const STAGE_LABELS: Record<ChatProgressStage, string> = {
  analyzing: "Đang phân tích câu hỏi và ngữ cảnh…",
  searching: "Đang tìm tư liệu trong kho di sản…",
  graph_search: "Đang đối chiếu thông tin liên quan…",
  web_search: "Đang tìm thêm nguồn web…",
  synthesizing: "Đang tổng hợp câu trả lời từ tư liệu…",
};

export function ChatProcessing({ question, stage }: ChatProcessingProps) {
  return (
    <details className={styles.root}>
      <summary className={styles.trigger}>
        <DownOutlined className={styles.chevron} aria-hidden="true" />
        <span className={styles.label} role="status">{STAGE_LABELS[stage]}</span>
      </summary>
      <div className={styles.panel}>
        <span className={styles.caption}>Câu hỏi</span>
        <p className={styles.question}>{question || "Đang gửi yêu cầu…"}</p>
        <p className={styles.hint}>Đang chờ phản hồi từ trợ lý.</p>
      </div>
    </details>
  );
}
