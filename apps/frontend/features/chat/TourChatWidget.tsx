"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { useHeritageTour } from "@/context/heritage-tour";
import { AUTH_CHANGE_EVENT, getAccessToken } from "@/lib/auth";
import { sceneConversationScope } from "@/lib/conversation-storage";
import { resolveTourArea } from "@/lib/tour-chat-scope";
import { resolveSceneByKey } from "@/lib/heritage";
import { sceneUrl } from "@/lib/tour-routes";
import { ChatOverlayWidget } from "@/features/chat/components/ChatOverlayWidget";
import type { ChatOverlayMessage } from "@/features/chat/types/chatOverlay";
import { useConversationSession } from "@/hooks/useConversationSession";
import { getTourSuggestions } from "@/services/chatService";
import type { Message, SceneDestination, SceneNavigationRequest } from "./types";

function initialTourMessages(): Message[] { return []; }

export function TourChatWidget() {
  const { payload, heritageSlug } = useHeritageTour();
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

  return <TourChatSession key={`${payload.heritage.id}:${heritageSlug}:${authIdentity ?? "guest"}`} />;
}

interface SceneHandoff {
  messageId: string;
  originKey: string;
  question: string;
  destination: SceneDestination;
}

function TourChatSession() {
  const { currentSceneKey } = useHeritageTour();
  const [handoff, setHandoffState] = useState<SceneHandoff | null>(null);
  const pending = useRef<SceneHandoff | null>(null);
  const retired = useRef(new Set<string>());
  const [retiredIds, setRetiredIds] = useState<ReadonlySet<string>>(retired.current);
  const setHandoff = useCallback((value: SceneHandoff | null) => {
    pending.current = value;
    setHandoffState(value);
  }, []);
  const takeHandoff = useCallback((messageId: string) => {
    const value = pending.current;
    if (value?.messageId !== messageId) return null;
    setHandoff(null);
    return value;
  }, [setHandoff]);
  const retire = useCallback((id: string) => {
    if (retired.current.has(id)) return false;
    retired.current.add(id);
    setRetiredIds(new Set(retired.current));
    return true;
  }, []);
  useEffect(() => {
    if (handoff && currentSceneKey !== handoff.originKey && currentSceneKey !== handoff.destination.scene_key) {
      setHandoff(null);
    }
  }, [currentSceneKey, handoff, setHandoff]);
  // Only the pending question crosses scenes. Histories still remount per scene,
  // and changing account/tour discards the entire handoff coordinator.
  return <AreaTourChat key={currentSceneKey} handoff={handoff} setHandoff={setHandoff}
    takeHandoff={takeHandoff} retiredIds={retiredIds} retire={retire} />;
}

function AreaTourChat({ handoff, setHandoff, takeHandoff, retiredIds, retire }: {
  handoff: SceneHandoff | null;
  setHandoff: (value: SceneHandoff | null) => void;
  takeHandoff: (messageId: string) => SceneHandoff | null;
  retiredIds: ReadonlySet<string>;
  retire: (id: string) => boolean;
}) {
  const router = useRouter();
  const { payload, heritageSlug, currentSceneKey, currentScene, chatMode,
    selectedHighlight, narrationStatus, chatOpen, setChatOpen, isSceneReady, sceneError } = useHeritageTour();
  const [openingQuestions, setOpeningQuestions] = useState<string[]>([]);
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
    currentScene?.id, currentSceneKey, currentScene?.slug,
    currentScene?.title, currentScene?.description, currentScene?.sequence,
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
  const latest = chat.messages.at(-1);
  const invitation = latest?.role === "assistant" && latest.sceneNavigation && !retiredIds.has(latest.id) ? latest : null;
  const canSend = !disabled && !chat.sending;

  useEffect(() => {
    if (!handoff || !canSend || !isSceneReady || sceneError
        || currentScene?.id !== handoff.destination.scene_id || currentSceneKey !== handoff.destination.scene_key) return;
    const pending = takeHandoff(handoff.messageId);
    if (pending) void chat.send(pending.question, undefined, {
      action: "arrived", question: pending.question, target_scene_id: pending.destination.scene_id,
    });
  }, [handoff, canSend, isSceneReady, sceneError, currentScene?.id, currentSceneKey, takeHandoff, chat.send]);

  const send = (text?: string) => {
    const content = (text ?? chat.input).trim();
    if (!content || !canSend) return;
    const waitingQuestion = handoff?.question ?? invitation?.sceneNavigation?.question;
    const retry = latest?.delivery === "failed" && latest.content === content ? latest.sceneNavigationRequest : undefined;
    const navigation: SceneNavigationRequest = retry ?? (waitingQuestion
      ? { action: "reply", question: waitingQuestion } : { action: "suggest" });
    setHandoff(null);
    if (invitation) retire(invitation.id);
    void chat.send(content, undefined, navigation);
  };
  const selectScene = (messageId: string, destination: SceneDestination) => {
    if (!canSend || invitation?.id !== messageId || !invitation.sceneNavigation
        || resolveSceneByKey(payload, destination.scene_key)?.id !== destination.scene_id
        || destination.scene_id === currentScene?.id || !retire(messageId)) return;
    setHandoff({ messageId, originKey: currentSceneKey, question: invitation.sceneNavigation.question, destination });
    router.push(sceneUrl(heritageSlug, destination.scene_key));
  };
  const answerHere = () => {
    const question = handoff?.question ?? invitation?.sceneNavigation?.question;
    if (!canSend || !question) return;
    if (invitation && !retire(invitation.id)) return;
    setHandoff(null);
    void chat.send(question, undefined, { action: "answer_here", question });
  };

  useEffect(() => {
    setOpeningQuestions([]);
    if (handoff || !chatOpen || hasConversation || !area || !hasIdentity || !chat.ready || chat.loadingOlder
        || !chatContext.tour_context) return;

    const controller = new AbortController();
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
      .then((questions) => setOpeningQuestions(questions))
      .catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === "AbortError")) setOpeningQuestions([]);
      });
    return () => controller.abort();
  }, [area, chat.completedStoryIds, chat.loadingOlder, chat.ready, chatContext, chatOpen, hasConversation, hasIdentity, handoff]);

  const overlayMessages = useMemo<ChatOverlayMessage[]>(() => chat.messages.map((message) => ({
    id: message.id, role: message.role, content: message.content,
    delivery: message.delivery,
    createdAt: message.createdAt ?? new Date(0).toISOString(),
    replyContext: message.replyContext, answerType: message.answerType,
    needsUserChoice: message.needsUserChoice, abstained: message.abstained, sources: message.sources,
    sceneNavigation: message.sceneNavigation,
    navigationDisabled: disabled || retiredIds.has(message.id),
    suggestions: message.followUpQuestions?.map((question) => ({ label: question, value: question })),
  })), [chat.messages, disabled, retiredIds]);

  return <ChatOverlayWidget
    open={chatOpen} onOpenChange={setChatOpen}
    messages={overlayMessages} input={chat.input} sending={chat.sending} progress={chat.progress} disabled={disabled}
    restoring={chat.restoring} warning={chat.warning}
    onRetryRestore={!chat.ready && !chat.restoring && area ? () => void chat.retryRestore() : undefined}
    hasOlder={chat.hasOlder} loadingOlder={chat.loadingOlder} onLoadOlder={() => void chat.loadOlder()}
    areaLabel={area?.title}
    sceneLabel={`${currentScene?.title ?? area?.title ?? ""} · ${chatMode === "scene" ? "Theo cảnh" : chatMode === "walk" ? "Đi bộ 3D" : "Khám phá 3D"}`}
    suggestions={openingQuestions.map((question) => ({ label: question, value: question }))}
    error={area ? chat.error : "Tour này chưa có khu vực hướng dẫn được xác nhận. Chat tạm khóa để tránh trả lời sai phạm vi."}
    onInputChange={chat.setInput} onSend={send}
    onSelectScene={selectScene} onAnswerHere={answerHere}
    navigationNotice={handoff ? (sceneError
      ? `Chưa tải được ${handoff.destination.scene_title}. Mình chưa tự giải thích tiếp.`
      : `Đang chờ cảnh ${handoff.destination.scene_title} sẵn sàng để giải thích tiếp…`) : undefined}
    onNewConversation={() => {
      setHandoff(null);
      if (invitation) retire(invitation.id);
      void chat.startNewConversation();
    }}
  />;
}
