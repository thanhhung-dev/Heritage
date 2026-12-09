import { API_BASE_URL } from "@/config/api";
import { getAccessToken } from "@/lib/auth";
import { apiFetch, parseApiResponse, ApiError } from "@/lib/api";
import { isConversationId, requestConversationHistory } from "@/lib/conversation-storage";
import { requestSceneChat } from "@/lib/scene-chat-request";
import { safeSourceUrl } from "@/lib/safe-source-url";
import { validateTourReply } from "@/lib/tour-chat-scope";
import type { Message, Source, TourChatContext, TourReplyContext, SceneNavigationRequest, SceneNavigationOffer } from "@/features/chat/types";

export interface ChatContextMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatMessageRequest {
  message: string;
  conversation_id?: string;
  start_new?: boolean;
  conversation_context?: ChatContextMessage[];
  recent_suggestions?: string[];
  active_area_id?: string;
  heritage_id?: number;
  heritage_context?: string | Record<string, unknown>;
  scene_context?: string | Record<string, unknown> | null;
  tour_context?: TourChatContext;
  scene_navigation?: SceneNavigationRequest;
}

export interface ChatReply {
  messageId: string;
  conversationId?: string;
  answer: string;
  sources: Source[];
  followUpQuestions: string[];
  correctedFrom?: string;
  correctedTo?: string;
  answerType?: string;
  needsUserChoice: boolean;
  abstained: boolean;
  replyContext?: TourReplyContext;
  sceneNavigation?: SceneNavigationOffer;
}

export type ChatProgressStage =
  | "analyzing"
  | "searching"
  | "graph_search"
  | "web_search"
  | "synthesizing";

export interface ConversationSummary {
  id: string;
  title: string;
  heritage_id: number | null;
  scene_id?: number | null;
  active_area_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConversationHistory {
  id: string;
  activeAreaId: string | null;
  sceneId: number | null;
  messages: Message[];
  totalMessages: number;
  hasMore: boolean;
  before: string | null;
}

/**
 * Standard Chat API Error for backward compatibility.
 */
export class ChatApiError extends ApiError {
  constructor(message: string, status: number) {
    super(message, status);
    this.name = "ChatApiError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function sourcesFrom(value: unknown): Source[] {
  if (!Array.isArray(value)) throw new ChatApiError("Trích dẫn từ máy chủ không đúng định dạng.", 502);
  return value.flatMap((source): Source[] => {
    if (!isRecord(source)) return [];
    const id = source.chunk_id ?? source.passage_id ?? source.id;
    return [{
      doc: typeof source.doc === "string" ? source.doc : undefined,
      heading: typeof source.heading === "string" ? source.heading : undefined,
      text: typeof source.text === "string" ? source.text : undefined,
      url: safeSourceUrl(typeof source.url === "string" ? source.url : null) ?? undefined,
      chunk_id: typeof id === "string" || typeof id === "number" ? String(id) : undefined,
      source_type: source.source_type === "web" ? "web" : source.source_type === "kb" ? "kb" : undefined,
      verification_status: source.verification_status === "unreviewed" ? "unreviewed" : undefined,
    }];
  });
}

function replyContextFrom(value: unknown): TourReplyContext | undefined {
  if (value == null) return undefined;
  if (!isRecord(value) || !Number.isInteger(value.scene_id) || Number(value.scene_id) <= 0
      || typeof value.scene_key !== "string" || !value.scene_key || value.scene_key.length > 80
      || typeof value.scene_title !== "string" || !value.scene_title || value.scene_title.length > 200
      || !["scene", "standard", "free", "walk"].includes(String(value.mode))
      || (value.highlight_id != null && (!Number.isInteger(value.highlight_id) || Number(value.highlight_id) <= 0))
      || (value.highlight_title != null && (typeof value.highlight_title !== "string" || value.highlight_title.length > 200))
      || (value.story_id != null && (typeof value.story_id !== "string" || !value.story_id || value.story_id.length > 80))) {
    throw new ChatApiError("Máy chủ trả ngữ cảnh tham quan không hợp lệ.", 502);
  }
  return value as unknown as TourReplyContext;
}

function navigationFrom(value: unknown): SceneNavigationOffer | undefined {
  if (value == null) return undefined;
  if (!isRecord(value) || typeof value.question !== "string" || !value.question.trim() || value.question.length > 8000
      || !Array.isArray(value.destinations) || value.destinations.length < 1 || value.destinations.length > 3
      || value.destinations.some((item: unknown) => !isRecord(item)
        || !Number.isSafeInteger(item.scene_id) || Number(item.scene_id) <= 0
        || typeof item.scene_key !== "string" || item.scene_key.length > 80 || !/^s(0|[1-9][0-9]*)$/.test(item.scene_key)
        || typeof item.scene_title !== "string" || !item.scene_title.trim() || item.scene_title.length > 200
        || typeof item.reason !== "string" || !item.reason.trim() || item.reason.length > 200)) {
    throw new ChatApiError("Gợi ý chuyển cảnh từ máy chủ không hợp lệ.", 502);
  }
  return value as unknown as SceneNavigationOffer;
}

function outcomeFrom(data: Record<string, unknown>) {
  return {
    correctedFrom: typeof data.corrected_from === "string" ? data.corrected_from : undefined,
    correctedTo: typeof data.corrected_to === "string" ? data.corrected_to : undefined,
    answerType: typeof data.answer_type === "string" ? data.answer_type : undefined,
    needsUserChoice: data.needs_user_choice === true,
    abstained: data.abstained === true,
    replyContext: replyContextFrom(data.reply_context),
    sceneNavigation: navigationFrom(data.scene_navigation),
  };
}

export async function sendChatMessage(request: ChatMessageRequest, signal?: AbortSignal): Promise<ChatReply> {
  const response = await requestSceneChat(API_BASE_URL, request, { accessToken: getAccessToken(), signal });
  const data = await parseApiResponse<Record<string, unknown>>(response);

  return chatReplyFrom(data, request);
}

export async function getTourSuggestions(
  request: ChatMessageRequest & { active_area_id: string; tour_context: TourChatContext },
  signal?: AbortSignal,
): Promise<string[]> {
  const response = await apiFetch("/chat/suggestions", {
    method: "POST",
    body: JSON.stringify(request),
  }, { accessToken: getAccessToken(), signal });
  const data = await parseApiResponse<Record<string, unknown>>(response);
  if (data.active_area_id !== request.active_area_id || !Array.isArray(data.suggestions)) {
    throw new ChatApiError("Gợi ý tham quan từ máy chủ không đúng định dạng.", 502);
  }
  return data.suggestions
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0 && item.length <= 200)
    .slice(0, 2);
}

function chatReplyFrom(data: unknown, request: ChatMessageRequest): ChatReply {
  if (!isRecord(data) || typeof data.answer !== "string") {
    throw new ChatApiError("Phản hồi chat không đúng định dạng.", 502);
  }
  const outcome = outcomeFrom(data);
  if (request.tour_context) {
    const expected = request.tour_context;
    const actual = outcome.replyContext;
    if (!actual || actual.scene_id !== expected.scene_id || actual.mode !== expected.mode
        || (actual.highlight_id ?? null) !== (expected.highlight_id ?? null)
        || (actual.story_id != null && actual.story_id !== expected.story_id)) {
      throw new ChatApiError("Máy chủ chưa xác nhận đúng ngữ cảnh của câu hỏi. Vui lòng cập nhật backend.", 502);
    }
  }

  const messageId = isConversationId(data.message_id)
    ? data.message_id
    : crypto.randomUUID();

  const followUpQuestions =
    request.active_area_id && data.active_area_id
      ? validateTourReply(data, request.active_area_id)
      : Array.isArray(data.follow_up_questions)
        ? data.follow_up_questions.filter((item): item is string => typeof item === "string").slice(0, 3)
        : Array.isArray(data.suggestions)
          ? data.suggestions.filter((item): item is string => typeof item === "string").slice(0, 3)
          : [];

  return {
    messageId,
    answer: data.answer,
    sources: sourcesFrom(data.sources),
    followUpQuestions,
    ...outcome,
  };
}

interface ChatStreamEvent {
  type: "status" | "result" | "error";
  stage?: ChatProgressStage;
  data?: unknown;
  message?: string;
  status?: number;
}

function parseChatStreamEvent(frame: string): ChatStreamEvent | null {
  const data = frame.split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
  if (!data) return null;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    throw new ChatApiError("Trạng thái xử lý từ máy chủ không đúng định dạng.", 502);
  }
  if (!isRecord(value) || !["status", "result", "error"].includes(String(value.type))) {
    throw new ChatApiError("Sự kiện xử lý từ máy chủ không hợp lệ.", 502);
  }
  if (value.type === "status" && !["analyzing", "searching", "graph_search", "web_search", "synthesizing"].includes(String(value.stage))) {
    throw new ChatApiError("Trạng thái xử lý từ máy chủ không hợp lệ.", 502);
  }
  return value as unknown as ChatStreamEvent;
}

export async function sendChatMessageWithProgress(
  request: ChatMessageRequest,
  onProgress: (stage: ChatProgressStage) => void,
  signal?: AbortSignal,
  persisted = false,
): Promise<ChatReply> {
  const token = getAccessToken();
  if (persisted && !token) throw new ChatApiError("Bạn cần đăng nhập để lưu hội thoại.", 401);
  const { conversation_context, ...ownedRequest } = request;
  const response = await apiFetch(persisted ? "/chat/message/stream" : "/chat/stream", {
    method: "POST",
    body: JSON.stringify(persisted ? ownedRequest : request),
    headers: { Accept: "text/event-stream" },
  }, { accessToken: token, signal }, API_BASE_URL);
  if (!response.ok) await parseApiResponse(response);
  if (!response.body) throw new ChatApiError("Máy chủ không mở luồng trạng thái xử lý.", 502);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: unknown;
  const consume = (frame: string) => {
    const event = parseChatStreamEvent(frame);
    if (!event) return;
    if (event.type === "status" && event.stage) onProgress(event.stage);
    if (event.type === "result") result = event.data;
    if (event.type === "error") {
      const status = typeof event.status === "number" && Number.isInteger(event.status) ? event.status : 500;
      throw new ChatApiError(typeof event.message === "string" ? event.message : "AI hiện không thể trả lời. Vui lòng thử lại.", status);
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) consume(frame);
      if (done) break;
    }
    if (buffer.trim()) consume(buffer);
  } finally {
    reader.releaseLock();
  }
  if (persisted && (!isRecord(result) || !isConversationId(result.conversation_id) || !isConversationId(result.message_id))) {
    throw new ChatApiError("Máy chủ chưa xác nhận đã lưu hội thoại.", 502);
  }
  return {
    ...chatReplyFrom(result, request),
    ...(persisted && isRecord(result) ? { conversationId: String(result.conversation_id) } : {}),
  };
}

export async function getCurrentConversation(heritageId: number, activeAreaId: string, signal?: AbortSignal, sceneId?: number): Promise<ConversationSummary | null> {
  const token = getAccessToken();
  if (!token) throw new ChatApiError("Bạn cần đăng nhập để khôi phục hội thoại.", 401);
  const query = new URLSearchParams({ heritage_id: String(heritageId), active_area_id: activeAreaId });
  if (sceneId !== undefined) query.set("scene_id", String(sceneId));
  const response = await apiFetch(`/chat/conversations/current?${query}`, {}, { accessToken: token, signal }, API_BASE_URL);
  const data = await parseApiResponse<{ conversation: ConversationSummary | null }>(response);
  if (!isRecord(data) || (data.conversation !== null && (!isRecord(data.conversation) || !isConversationId(data.conversation.id)))) {
    throw new ChatApiError("Hội thoại hiện hành không đúng định dạng.", 502);
  }
  if (sceneId !== undefined && data.conversation && data.conversation.scene_id !== sceneId) {
    throw new ChatApiError("Máy chủ chưa xác nhận đúng phiên chat của cảnh. Vui lòng cập nhật backend.", 502);
  }
  return data.conversation;
}

export async function listConversations(signal?: AbortSignal): Promise<ConversationSummary[]> {
  const response = await requestConversationHistory(API_BASE_URL, { limit: 100 }, { accessToken: getAccessToken(), signal });
  const data = await parseApiResponse<unknown>(response);
  if (!Array.isArray(data)) throw new ChatApiError("Danh sách hội thoại không đúng định dạng.", 502);
  return data.filter((row): row is ConversationSummary => isRecord(row) && isConversationId(row.id) && typeof row.title === "string");
}

export async function getConversationHistory(
  id: string, signal?: AbortSignal, page: number | { latest: true; before?: string } = 0,
): Promise<ConversationHistory> {
  const response = await requestConversationHistory(API_BASE_URL, { id, limit: 100,
    ...(typeof page === "number" ? { offset: page } : page),
  }, { accessToken: getAccessToken(), signal });
  const data = await parseApiResponse<Record<string, unknown>>(response);

  if (!isRecord(data) || data.id !== id || !Array.isArray(data.messages) || typeof data.total_messages !== "number") {
    throw new ChatApiError("Lịch sử chat không đúng định dạng.", 502);
  }

  const messages = data.messages.map((row): Message => {
    if (!isRecord(row) || !isConversationId(row.id) || row.conversation_id !== id
        || (row.role !== "user" && row.role !== "assistant") || typeof row.content !== "string") {
      throw new ChatApiError("Tin nhắn trong lịch sử không đúng định dạng.", 502);
    }
    return {
      id: row.id,
      role: row.role,
      content: row.content,
      sources: sourcesFrom(row.sources),
      createdAt: typeof row.created_at === "string" ? row.created_at : undefined,
      followUpQuestions: Array.isArray(row.follow_up_questions)
        ? row.follow_up_questions.filter((item): item is string => typeof item === "string").slice(0, 3) : [],
      ...outcomeFrom(row),
    };
  });

  return {
    id,
    sceneId: typeof data.scene_id === "number" ? data.scene_id : null,
    activeAreaId: typeof data.active_area_id === "string" ? data.active_area_id : null,
    messages,
    totalMessages: data.total_messages,
    hasMore: data.has_more === true,
    before: isConversationId(data.before) ? data.before : null,
  };
}

export async function deleteConversation(id: string, signal?: AbortSignal): Promise<void> {
  const response = await requestConversationHistory(API_BASE_URL, { id, method: "DELETE" }, { accessToken: getAccessToken(), signal });
  if (!response.ok) {
    await parseApiResponse(response);
  }
}
