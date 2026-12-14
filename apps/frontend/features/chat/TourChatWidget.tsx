"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useHeritageTour } from "@/context/heritage-tour";
import { AUTH_CHANGE_EVENT, getAccessToken } from "@/lib/auth";
import { sceneConversationScope } from "@/lib/conversation-storage";
import { resolveTourArea } from "@/lib/tour-chat-scope";
import { ChatOverlayWidget } from "@/features/chat/components/ChatOverlayWidget";
import type { ChatOverlayMessage } from "@/features/chat/types/chatOverlay";
import { useConversationSession } from "@/hooks/useConversationSession";
import { getTourSuggestions } from "@/services/chatService";
import type { Message } from "./types";

function initialTourMessages(): Message[] { return []; }

export function TourChatWidget() {
  const { payload, heritageSlug, currentSceneKey } = useHeritageTour();
  const [authIdentity, setAuthIdentity] = useState(getAccessToken);

  useEffect(() => {
    const updateAccount = () => setAuthIdentity(getAccessToken());
    const storageChanged = (event: StorageEvent) => {
      if (event.key === null || event.key === "heritage_access_token" || event.key === "heritage_user") updateAccount();
    };
    updateAccount();
    window.addEventListener(AUTH_CHANGE_EVENT, updateAccount);
    window.addEventListener("storage", storageChanged);
    return () => {
      window.removeEventListener(AUTH_CHANGE_EVENT, updateAccount);
      window.removeEventListener("storage", storageChanged);
    };
  }, []);

  return <AreaTourChat key={`${payload.heritage.id}:${heritageSlug}:${currentSceneKey}:${authIdentity ?? "guest"}`} />;
}

function AreaTourChat() {
  const { payload, heritageSlug, currentSceneKey, currentScene, chatMode,
    selectedHighlight, narrationStatus, chatOpen, setChatOpen } = useHeritageTour();
  const [promptQuestion, setPromptQuestion] = useState<string | null>(null);
  const [pageVisible, setPageVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  const requestedPrompt = useRef(false);
  const openedChat = useRef(chatOpen);
  const promptRequest = useRef<AbortController | null>(null);
  const area = resolveTourArea(heritageSlug);
  const hasIdentity = !!currentScene && currentScene.id > 0 && payload.heritage.id > 0;
  const chatContext = useMemo(() => ({
    active_area_id: area?.id,
    ...(Number.isInteger(payload.heritage.id) && payload.heritage.id > 0 ? { heritage_id: payload.heritage.id } : {}),
    heritage_context: {
      id: payload.heritage.id, slug: heritageSlug, title: payload.heritage.title, region: payload.heritage.region,
    },
    scene_context: currentScene ? {
      id: currentScene.id, key: currentSceneKey, slug: currentScene.slug,
      title: currentScene.title, description: currentScene.description?.slice(0, 300) ?? null,
      sequence: currentScene.sequence,
    } : null,
    ...(hasIdentity ? {
      tour_context: {
        scene_id: currentScene!.id, mode: chatMode,
        highlight_id: selectedHighlight?.id ?? null, narration: narrationStatus,
      }
    } : {}),
  }), [
    area?.id, payload.heritage.id, heritageSlug,
    payload.heritage.title, payload.heritage.region,
    currentScene, currentSceneKey,
    hasIdentity, chatMode, selectedHighlight?.id, narrationStatus,
  ]);
  const chat = useConversationSession({
    scope: sceneConversationScope(payload.heritage.id, area?.id ?? heritageSlug, currentSceneKey),
    initialMessages: initialTourMessages,
    persistTour: true,
    disabled: !area || !hasIdentity,
    context: chatContext,
  });
  const hasConversation = chat.messages.some((message) => message.role === "user");
  const disabled = !area || !hasIdentity || !chat.ready || chat.loadingOlder;
  const canSend = !disabled && !chat.sending;

  const send = (text?: string) => {
    const content = (text ?? chat.input).trim();
    if (!content || !canSend) return;
    void chat.send(content);
  };

  useEffect(() => {
    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  useEffect(() => () => {
    promptRequest.current?.abort();
    requestedPrompt.current = false;
  }, []);

  useEffect(() => {
    if (!chatOpen) return;
    openedChat.current = true;
    promptRequest.current?.abort();
    setPromptQuestion(null);
  }, [chatOpen]);

  useEffect(() => {
    if (narrationStatus !== "skipped") return;
    promptRequest.current?.abort();
    setPromptQuestion(null);
  }, [narrationStatus]);

  useEffect(() => {
    if (requestedPrompt.current || openedChat.current || chatOpen || hasConversation
        || narrationStatus !== "partial" || chatMode !== "scene" || !pageVisible
        || !area || !hasIdentity || !chat.ready || chat.loadingOlder || !chatContext.tour_context) return;

    const controller = new AbortController();
    requestedPrompt.current = true;
    promptRequest.current = controller;
    void getTourSuggestions({
      ...chatContext,
      active_area_id: area.id,
      message: "",
      tour_context: {
        ...chatContext.tour_context,
        story_id: null,
        completed_story_ids: chat.completedStoryIds,
      },
      recent_suggestions: [],
    }, controller.signal)
      .then((questions) => {
        if (!controller.signal.aborted) setPromptQuestion(questions[0] ?? null);
      })
      .catch(() => {});
  }, [area, chat.completedStoryIds, chat.loadingOlder, chat.ready, chatContext, chatOpen, chatMode,
    hasConversation, hasIdentity, narrationStatus, pageVisible]);

  const overlayMessages = useMemo<ChatOverlayMessage[]>(() => chat.messages.map((message) => ({
    id: message.id, role: message.role, content: message.content,
    delivery: message.delivery,
    createdAt: message.createdAt ?? new Date(0).toISOString(),
    replyContext: message.replyContext, answerType: message.answerType,
    needsUserChoice: message.needsUserChoice, abstained: message.abstained, sources: message.sources,
    sceneNavigation: message.sceneNavigation,
    suggestions: message.followUpQuestions?.map((question) => ({ label: question, value: question })),
  })), [chat.messages]);

  return <ChatOverlayWidget
    open={chatOpen} onOpenChange={(open) => {
      if (open) {
        openedChat.current = true;
        promptRequest.current?.abort();
        setPromptQuestion(null);
      }
      setChatOpen(open);
    }}
    messages={overlayMessages} input={chat.input} sending={chat.sending} progress={chat.progress} disabled={disabled}
    restoring={chat.restoring} warning={chat.warning}
    onRetryRestore={!chat.ready && !chat.restoring && area ? () => void chat.retryRestore() : undefined}
    hasOlder={chat.hasOlder} loadingOlder={chat.loadingOlder} onLoadOlder={() => void chat.loadOlder()}
    areaLabel={area?.title}
    sceneLabel={`${currentScene?.title ?? area?.title ?? ""} · ${chatMode === "scene" ? "Theo cảnh" : chatMode === "walk" ? "Đi bộ 3D" : "Khám phá 3D"}`}
    question={promptQuestion} suggestions={[]}
    error={area ? chat.error : "Tour này chưa có khu vực hướng dẫn được xác nhận. Chat tạm khóa để tránh trả lời sai phạm vi."}
    onInputChange={chat.setInput} onSend={send}
    onNewConversation={() => void chat.startNewConversation()}
  />;
}
