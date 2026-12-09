"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AUTH_CHANGE_EVENT, getAccessToken, getUser } from "@/lib/auth";
import { createConversationContext } from "@/lib/scene-chat-request";
import { ApiError } from "@/lib/api";
import {
  guestConversationKey, GUEST_CHAT_TTL_MS, readGuestConversation, saveGuestConversation,
  type GuestConversation,
} from "@/lib/conversation-storage";
import {
  sendChatMessageWithProgress,
  getCurrentConversation, getConversationHistory,
  type ChatProgressStage,
  type ChatMessageRequest,
} from "@/services/chatService";
import type { Message, SceneNavigationRequest } from "@/features/chat/types";

/** ≥ backend CHAT_TIMEOUT_SECONDS (120s) so a 504 can reach the client first. */
const CHAT_ABORT_MS = 130_000;

export function getConversationAccountId(): string | null {
  return getAccessToken() ? getUser()?.account_id ?? "authenticated" : null;
}

export function useConversationSession({
  scope,
  initialMessages,
  context = {},
  disabled = false,
  persistTour = false,
}: {
  scope: string;
  initialMessages: () => Message[];
  context?: Omit<ChatMessageRequest, "message" | "conversation_context">;
  disabled?: boolean;
  persistTour?: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<ChatProgressStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [completedStoryIds, setCompletedStoryIds] = useState<string[]>([]);
  const owner = useRef(getConversationAccountId()).current;
  const ownerToken = useRef(getAccessToken()).current;
  const pending = useRef<AbortController | null>(null);
  const [restoring, setRestoring] = useState(persistTour);
  const [ready, setReady] = useState(!persistTour);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [before, setBefore] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const conversationId = useRef<string | null>(null);
  const startNew = useRef(false);
  const guest = useRef<GuestConversation | null>(null);
  const guestStorage = useRef(false);
  const lifecycle = useRef(0);
  const visibleMessages = useRef(messages);
  const heritageId = context.heritage_id;
  const areaId = context.active_area_id;
  const sceneId = context.tour_context?.scene_id;
  const isOwner = useCallback(() => persistTour
    ? getAccessToken() === ownerToken : getConversationAccountId() === owner,
  [owner, ownerToken, persistTour]);

  const showMessages = useCallback((next: Message[]) => {
    visibleMessages.current = next;
    setMessages(next);
  }, []);

  const storageWarning = useCallback((failure?: unknown) => {
    guestStorage.current = false;
    setWarning(failure instanceof Error && failure.message.includes("1 MiB") ? failure.message
      : "Không thể lưu lịch sử trên trình duyệt này. Chat hiện chỉ giữ tạm trong trang và sẽ mất khi rời trang.");
  }, []);

  const writeGuest = useCallback((value: GuestConversation) => {
    guest.current = value;
    if (guestStorage.current) {
      try { saveGuestConversation(localStorage, value); } catch (failure) { storageWarning(failure); }
    }
  }, [storageWarning]);

  const restore = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const version = ++lifecycle.current;
    const current = () => version === lifecycle.current && !controller.signal.aborted && isOwner();
    conversationId.current = null;
    startNew.current = false;
    guest.current = null;
    showMessages(initialMessages());
    setInput(""); setError(null); setBefore(null); setSending(false); setProgress(null);
    setCompletedStoryIds([]); setReady(!persistTour); setRestoring(persistTour); setLoadingOlder(false);
    try {
      if (!persistTour) return;
      if (owner) {
        if (!heritageId || !areaId) throw new Error("Tour chưa có danh tính hợp lệ để khôi phục chat.");
        const saved = await getCurrentConversation(heritageId, areaId, controller.signal, sceneId);
        if (!current()) return;
        if (saved) {
          const history = await getConversationHistory(saved.id, controller.signal, { latest: true });
          if (!current()) return;
          if (history.activeAreaId !== areaId || (sceneId !== undefined && history.sceneId !== sceneId)) throw new Error("Lịch sử không khớp cảnh đang mở.");
          conversationId.current = saved.id;
          showMessages(history.messages);
          setBefore(history.hasMore ? history.before : null);
        }
      } else {
        guestStorage.current = typeof navigator.locks?.request === "function";
        if (!guestStorage.current) storageWarning();
        else {
          await navigator.locks.request(guestConversationKey(scope), { signal: controller.signal }, () => {
            if (!current()) return;
            try {
              guest.current = readGuestConversation(localStorage, scope);
              showMessages(guest.current?.messages ?? initialMessages());
            } catch (failure) { storageWarning(failure); }
          });
        }
      }
      if (current()) setReady(true);
    } catch (failure) {
      if (current()) setError(failure instanceof Error ? failure.message : "Không thể khôi phục hội thoại.");
    } finally {
      if (pending.current === controller) { pending.current = null; setRestoring(false); }
    }
  }, [areaId, heritageId, sceneId, initialMessages, isOwner, owner, persistTour, scope, showMessages, storageWarning]);

  const startNewConversation = useCallback(async () => {
    pending.current?.abort();
    pending.current = null;
    const version = ++lifecycle.current;
    const reset = () => {
      if (version !== lifecycle.current || !isOwner()) return;
      const value: GuestConversation = { version: 1, scope, generation: crypto.randomUUID(), messages: [], lastActivityAt: Date.now() };
      if (persistTour && !owner) writeGuest(value);
      conversationId.current = null;
      startNew.current = Boolean(owner && persistTour);
      showMessages(initialMessages());
      setReady(true); setBefore(null); setRestoring(false); setLoadingOlder(false);
    };
    setInput("");
    setSending(false);
    setProgress(null);
    setError(null);
    setCompletedStoryIds([]);
    if (persistTour && !owner && guestStorage.current) {
      setRestoring(true); setReady(false);
      await navigator.locks.request(guestConversationKey(scope), reset);
    } else reset();
  }, [initialMessages, isOwner, owner, persistTour, scope, showMessages, writeGuest]);

  useEffect(() => {
    void restore();
    return () => { ++lifecycle.current; pending.current?.abort(); };
  }, [restore]);

  useEffect(() => {
    const authChanged = () => {
      if (isOwner()) return;
      ++lifecycle.current;
      pending.current?.abort();
      showMessages([]); setInput(""); setReady(false);
    };
    const changedInAnotherTab = (event: StorageEvent) => {
      if (event.key === null || event.key === "heritage_access_token" || event.key === "heritage_user") authChanged();
    };
    window.addEventListener(AUTH_CHANGE_EVENT, authChanged);
    window.addEventListener("storage", changedInAnotherTab);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, authChanged);
      window.removeEventListener("storage", changedInAnotherTab);
    };
  }, [isOwner, showMessages]);

  useEffect(() => {
    if (!persistTour || owner) return;
    const sync = () => {
      if (pending.current || getAccessToken() !== ownerToken) return;
      if (guestStorage.current) {
        const version = lifecycle.current;
        void navigator.locks.request(guestConversationKey(scope), { ifAvailable: true }, (lock) => {
          if (!lock || pending.current || version !== lifecycle.current || getAccessToken() !== ownerToken) return;
          try {
            const saved = readGuestConversation(localStorage, scope);
            if (JSON.stringify(saved) !== JSON.stringify(guest.current)) {
              guest.current = saved;
              showMessages(saved?.messages ?? initialMessages());
            }
          } catch (failure) { storageWarning(failure); }
        });
        return;
      }
      if (guest.current && Date.now() - guest.current.lastActivityAt >= GUEST_CHAT_TTL_MS) {
        guest.current = null;
        showMessages(initialMessages());
      }
    };
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === guestConversationKey(scope)) sync();
    };
    const visible = () => { if (document.visibilityState === "visible") sync(); };
    window.addEventListener("storage", storageChanged);
    document.addEventListener("visibilitychange", visible);
    const expiry = guest.current ? window.setTimeout(sync,
      Math.max(0, guest.current.lastActivityAt + GUEST_CHAT_TTL_MS - Date.now()),
    ) : undefined;
    return () => {
      window.removeEventListener("storage", storageChanged);
      document.removeEventListener("visibilitychange", visible);
      window.clearTimeout(expiry);
    };
  }, [initialMessages, messages, owner, ownerToken, persistTour, scope, showMessages, storageWarning]);

  const loadOlder = useCallback(async () => {
    const id = conversationId.current;
    if (!id || !before || pending.current || getAccessToken() !== ownerToken) return;
    const controller = new AbortController();
    pending.current = controller; setLoadingOlder(true); setError(null);
    try {
      const history = await getConversationHistory(id, controller.signal, { latest: true, before });
      if (controller.signal.aborted || pending.current !== controller || getAccessToken() !== ownerToken) return;
      const ids = new Set(visibleMessages.current.map((message) => message.id));
      showMessages([...history.messages.filter((message) => !ids.has(message.id)), ...visibleMessages.current]);
      setBefore(history.hasMore ? history.before : null);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Không thể tải tin cũ.");
    } finally {
      if (pending.current === controller) { pending.current = null; setLoadingOlder(false); }
    }
  }, [before, ownerToken, showMessages]);

  const send = useCallback(
    async (text?: string, storyId?: string, navigation?: SceneNavigationRequest) => {
      const content = (text ?? input).trim();
      if (!content || disabled || !ready || pending.current || !isOwner()) return;
      const controller = new AbortController();
      pending.current = controller;
      let timedOut = false;
      const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, CHAT_ABORT_MS);
      setInput("");
      setSending(true);
      setProgress("analyzing");
      setError(null);
      const isCurrent = () =>
        !controller.signal.aborted &&
        pending.current === controller &&
        isOwner();
      const perform = async () => {
        if (!isCurrent()) return;
        let history = visibleMessages.current;
        if (persistTour && !owner) {
          if (guestStorage.current) {
            try { guest.current = readGuestConversation(localStorage, scope); }
            catch (failure) { storageWarning(failure); }
          }
          if (guest.current && Date.now() - guest.current.lastActivityAt >= GUEST_CHAT_TTL_MS) guest.current = null;
          guest.current ??= { version: 1, scope, generation: crypto.randomUUID(), messages: [], lastActivityAt: Date.now() };
          history = guest.current.messages;
        }
        history = history.filter((message) => message.delivery !== "failed");
        const userMessage: Message = { id: crypto.randomUUID(), role: "user", content, createdAt: new Date().toISOString(), delivery: "pending",
          sceneNavigationRequest: navigation };
        const withUser = [...history, userMessage];
        showMessages(withUser);
        if (persistTour && !owner && guest.current) writeGuest({ ...guest.current, messages: withUser, lastActivityAt: Date.now() });
        const generation = guest.current?.generation;
        try {
        const response = await sendChatMessageWithProgress(
          {
            ...context,
            ...(navigation ? { scene_navigation: navigation } : {}),
            ...(context.tour_context ? { tour_context: {
              ...context.tour_context, story_id: storyId ?? null, completed_story_ids: [...completedStoryIds],
            } } : {}),
            message: content,
            recent_suggestions: history
              .filter((message) => message.role === "assistant")
              .flatMap((message) => message.followUpQuestions ?? [])
              .slice(-6)
              .map((question) => question.slice(0, 200)),
            ...(persistTour && owner ? {
              ...(conversationId.current ? { conversation_id: conversationId.current } : {}), start_new: startNew.current,
            } : { conversation_context: createConversationContext(history.filter((message) => message.id !== "mila-welcome" && !message.delivery)) }),
          },
          setProgress,
          controller.signal,
          Boolean(persistTour && owner),
        );
        if (!isCurrent()) return;
        if (persistTour && !owner && guest.current) {
          let stored: GuestConversation | null = guest.current;
          if (guestStorage.current) {
            try { stored = readGuestConversation(localStorage, scope); }
            catch (failure) { storageWarning(failure); }
          }
          if (!stored || stored.generation !== generation || Date.now() - stored.lastActivityAt >= GUEST_CHAT_TTL_MS) {
            guest.current = stored; showMessages(stored?.messages ?? initialMessages());
            return;
          }
        }
        if (response.conversationId) { conversationId.current = response.conversationId; startNew.current = false; }
        if (response.answerType === "answered" && storyId && response.replyContext?.story_id === storyId) {
          setCompletedStoryIds((previous) => [...previous.filter((id) => id !== storyId), storyId].slice(-32));
        }
        const completed: Message[] = [
          ...history, { ...userMessage, delivery: undefined },
          {
            id: response.messageId,
            role: "assistant",
            content: response.answer,
            sources: response.sources,
            createdAt: new Date().toISOString(),
            correctedFrom: response.correctedFrom,
            correctedTo: response.correctedTo,
            answerType: response.answerType,
            needsUserChoice: response.needsUserChoice,
            abstained: response.abstained,
            replyContext: response.replyContext,
            followUpQuestions: response.followUpQuestions,
            sceneNavigation: response.sceneNavigation,
          },
        ];
        showMessages(completed);
        if (persistTour && !owner && guest.current) writeGuest({ ...guest.current, messages: completed, lastActivityAt: Date.now() });
        } catch (failure) {
          if (isCurrent()) {
            const failed: Message[] = [...history, { ...userMessage, delivery: "failed" }];
            showMessages(failed);
            if (persistTour && !owner && guest.current) writeGuest({ ...guest.current, messages: failed });
          }
          throw failure;
        }
      };
      try {
        if (persistTour && !owner && guestStorage.current) {
          await navigator.locks.request(guestConversationKey(scope), { ifAvailable: true }, async (lock) => {
            if (!lock) throw new Error("Tour này đang gửi chat ở tab khác. Hãy chờ phản hồi rồi gửi lại.");
            await perform();
          });
        } else await perform();
      } catch (failure) {
        if (timedOut && pending.current === controller && isOwner()) {
          setError("AI phản hồi quá thời gian chờ. Bạn có thể gửi lại; yêu cầu trước có thể đã được máy chủ xử lý.");
        } else if (isCurrent()) {
          setError(
            failure instanceof Error ? failure.message : "Không thể gửi câu hỏi. Vui lòng thử lại.",
          );
          if (persistTour && owner && failure instanceof ApiError && [401, 403, 404, 409].includes(failure.status)) {
            setReady(false);
          }
        }
      } finally {
        window.clearTimeout(timeout);
        if (pending.current === controller) {
          pending.current = null;
          setSending(false);
          setProgress(null);
        }
      }
    },
    [context, disabled, input, isOwner, owner, completedStoryIds, initialMessages, persistTour, ready, scope, showMessages, storageWarning, writeGuest],
  );

  return { messages, input, setInput, sending, progress, error, send, startNewConversation, completedStoryIds,
    restoring, ready, warning, loadOlder, loadingOlder, hasOlder: before !== null, retryRestore: restore };
}
