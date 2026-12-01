"use client";

import { useEffect, useRef } from "react";
import { Bubble } from "@ant-design/x";
import type { BubbleListProps } from "@ant-design/x";
import type { Message } from "@/features/chat/types";
import ChatInput from "./ChatInput";
import { ChatActions } from "./ChatActions";
import { ChatSourceLinks } from "@/features/chat/components/ChatSourceLinks";
import { ChatProcessing } from "@/features/chat/components/ChatProcessing";
import type { ChatProgressStage } from "@/services/chatService";
import { MilaAvatar } from "@/features/chat/components/ChatToggleButton";
import styles from "../chat.module.css";

interface ChatViewProps {
  messages: Message[];
  input: string;
  loading: boolean;
  progress: ChatProgressStage | null;
  onInputChange: (value: string) => void;
  onSend: (text?: string) => void;
  compact?: boolean;
}

export function ChatView({
  messages,
  input,
  loading,
  progress,
  onInputChange,
  onSend,
  compact = false,
}: ChatViewProps) {
  const listRef = useRef<React.ComponentRef<typeof Bubble.List>>(null);

  useEffect(() => {
    const box = listRef.current?.scrollBoxNativeElement;
    if (box) {
      box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
    }
  }, [messages, loading]);

  const items: BubbleListProps["items"] = [
    ...messages.map((msg, messageIndex) => ({
      key: msg.id,
      role: msg.role === "user" ? "user" : "ai",
      content: msg.content,
      footer:
        msg.role === "assistant" ? (
          <div className={styles.assistantFooter}>
            <ChatSourceLinks sources={msg.sources} />
            <ChatActions content={msg.content} />
            {messageIndex === messages.length - 1 && !loading && !!msg.followUpQuestions?.length && (
              <div className={styles.followUps} aria-label="Câu hỏi gợi ý">
                {msg.followUpQuestions.slice(0, 2).map((question) => (
                  <button key={question} type="button" disabled={loading} onClick={() => onSend(question)}>
                    {question}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : undefined,
    })),
    ...(loading
      ? [
          {
            key: "typing",
            role: "ai",
            avatar: null,
            content: (
              <ChatProcessing question={[...messages].reverse().find((message) => message.role === "user")?.content ?? ""}
                stage={progress ?? "analyzing"} />
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <Bubble.List
        ref={listRef}
        className={`${styles.chatMessages} ${compact ? styles.compactChatMessages : ""}`}
        autoScroll={false}
        styles={{ scroll: { height: "100%" } }}
        items={items}
        role={{
          user: {
            placement: "end",
            variant: "filled",
            shape: "corner",
          },
          ai: {
            placement: "start",
            variant: "borderless",
            avatar: <MilaAvatar />,
          },
        }}
      />

      <div className={`${styles.inputArea} ${compact ? styles.compactInputArea : ""}`}>
        <div className={styles.inputAreaInner}>
          <ChatInput
            value={input}
            onChange={onInputChange}
            onSubmit={() => onSend()}
            placeholder="Hỏi thêm…"
            loading={loading}
            allowAttachments={!compact}
          />
          <div className={`${styles.inputAreaDisclaimer} ${compact ? styles.compactDisclaimer : ""}`}>
            Trợ lý AI có thể mắc lỗi. Hãy đối chiếu thông tin với nguồn tham khảo.
          </div>
        </div>
      </div>
    </>
  );
}
