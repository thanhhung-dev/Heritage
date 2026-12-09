"use client";

import { useLayoutEffect, useRef } from "react";
import { ChatSourceLinks } from "@/features/chat/components/ChatSourceLinks";
import { ChatMarkdown } from "@/features/chat/components/ChatMarkdown";
import { ChatActions } from "@/features/chat/components/ChatActions";
import { ChatProcessing } from "@/features/chat/components/ChatProcessing";
import type { ChatOverlayMessage, ChatOverlaySuggestion } from "@/features/chat/types/chatOverlay";
import type { SceneDestination } from "@/features/chat/types";
import type { ChatProgressStage } from "@/services/chatService";
import styles from "@/features/chat/chat-overlay.module.css";

interface ChatMessageListProps {
  messages: ChatOverlayMessage[];
  sending: boolean;
  progress: ChatProgressStage | null;
  onSend: (text?: string) => void;
  hideWelcome: boolean;
  hasOlder?: boolean;
  loadingOlder?: boolean;
  onLoadOlder?: () => void;
  fallbackSuggestions?: readonly ChatOverlaySuggestion[];
  onSelectScene?: (messageId: string, destination: SceneDestination) => void;
  onAnswerHere?: () => void;
}

export function ChatMessageList({ messages, sending, progress, onSend, hideWelcome, fallbackSuggestions = [], hasOlder, loadingOlder, onLoadOlder, onSelectScene, onAnswerHere }: ChatMessageListProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const previous = useRef({ first: messages[0]?.id, last: messages.at(-1)?.id, height: 0 });
  const latestMessage = messages[messages.length - 1];
  const followUpSuggestions = latestMessage?.suggestions?.length
    ? latestMessage.suggestions
    : fallbackSuggestions;
  useLayoutEffect(() => {
    const container = scroll.current;
    if (!container) return;
    const prepended = previous.current.first && previous.current.first !== messages[0]?.id && previous.current.last === messages.at(-1)?.id;
    if (prepended) container.scrollTop += container.scrollHeight - previous.current.height;
    else end.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    previous.current = { first: messages[0]?.id, last: messages.at(-1)?.id, height: container.scrollHeight };
  }, [messages, sending]);

  return (
    <div ref={scroll} className={styles.messages} role="log" aria-live="polite" aria-relevant="additions text"
      aria-label="Heritage AI conversation">
      {hasOlder && <button type="button" className={styles.inlineFollowUpLink} disabled={loadingOlder || sending}
        onClick={onLoadOlder}>{loadingOlder ? "Đang tải tin cũ…" : "Tải tin nhắn cũ hơn"}</button>}
      {messages.map((message, messageIndex) => (
        <article key={message.id} aria-hidden={message.id === "mila-welcome" && hideWelcome}
          className={`${styles.message} ${message.role === "user" ? styles.userMessage : ""} ${message.id === "mila-welcome" ? styles.welcomeMessage : ""}`}>
          <div className={styles.messageBody}>
            {message.role === "user" && <time className={styles.timestamp} dateTime={message.createdAt}>
              {new Date(message.createdAt).toLocaleTimeString("vi", { hour: "2-digit", minute: "2-digit" })}
            </time>}
            {message.answerType === "development_mock" && <span className={styles.answerStatus}>Sample answer</span>}
            {message.delivery === "failed" && !sending && (
              <span className={styles.answerStatus}>
                Chưa xác nhận gửi thành công —{" "}
                <button type="button" className={styles.retryButton} onClick={() => onSend(message.content)}>
                  gửi lại
                </button>
              </span>
            )}
            {message.needsUserChoice && !message.sceneNavigation && <span className={styles.answerStatus}>Cần làm rõ đối tượng</span>}
            {message.abstained && message.answerType !== "out_of_scope"
              && message.answerType !== "insufficient_evidence" && (
              <span className={styles.answerStatus}>Chưa có câu trả lời được xác minh</span>
            )}
            <div className={styles.messageText}>
              {message.role === "assistant" ? (
                <ChatMarkdown content={message.content} animate={message.id !== "mila-welcome"}
                  trailing={message.sources?.length ? <ChatSourceLinks sources={message.sources.filter((source) => source.source_type === "web")} iconOnly /> : undefined} />
              ) : (
                <p>{message.content}</p>
              )}
            </div>
            {message.role === "assistant" && message.id !== "mila-welcome" && (
              <ChatActions content={message.content} />
            )}
            {message.role === "assistant" && message.sceneNavigation && onSelectScene && (
              <div className={styles.sceneChoices} role="group" aria-label="Chọn cảnh để quan sát">
                {message.sceneNavigation.destinations.map((destination) => (
                  <button type="button" key={destination.scene_id} className={styles.sceneChoice}
                    disabled={sending || message.navigationDisabled || messageIndex !== messages.length - 1}
                    onClick={() => onSelectScene(message.id, destination)}>
                    <span>Đến {destination.scene_title} <span aria-hidden="true">↗</span></span>
                    <small>{destination.reason}</small>
                  </button>
                ))}
                {messageIndex === messages.length - 1 && !message.navigationDisabled && onAnswerHere && (
                  <button type="button" className={styles.inlineFollowUpLink} disabled={sending} onClick={onAnswerHere}>
                    Giải thích ngay tại đây
                  </button>
                )}
              </div>
            )}
            {message.role === "assistant" && messageIndex === messages.length - 1
              && !sending && followUpSuggestions.length ? (
              <div className={styles.inlineFollowUp} role="group" aria-label="Khám phá tiếp">
                {followUpSuggestions.slice(0, 2).map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className={styles.inlineFollowUpLink}
                      disabled={sending}
                      onClick={() => onSend(item.value)}
                    >
                      {item.label}
                    </button>
                ))}
              </div>
            ) : null}
          </div>
        </article>
      ))}
      {sending && (
        <div className={styles.message}>
          <div className={styles.messageBody}>
            <ChatProcessing question={[...messages].reverse().find((message) => message.role === "user")?.content ?? ""}
              stage={progress ?? "analyzing"} />
          </div>
        </div>
      )}
      <div ref={end} className={styles.scrollEnd} aria-hidden="true" />
    </div>
  );
}
