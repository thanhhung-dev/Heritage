import { buildApiUrl } from "./api";
import type { Message } from "../features/chat/types";

export const GUEST_CHAT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const GUEST_PREFIX = "heritage:guest-chat:v1:";
const MAX_GUEST_BYTES = 1024 * 1024;

export interface GuestConversation {
  version: 1;
  scope: string;
  generation: string;
  lastActivityAt: number;
  messages: Message[];
}

/** Scene identity is independent of selected point, mode and camera position. */
export function sceneConversationScope(heritageId: number, areaId: string, sceneKey: string): string {
  return `tour:${heritageId}:${areaId}:scene:${sceneKey}`;
}

export function guestConversationKey(scope: string): string {
  return `${GUEST_PREFIX}${encodeURIComponent(scope)}`;
}

/** Reads never refresh inactivity. Storage access errors are visible to the caller. */
export function readGuestConversation(
  storage: Pick<Storage, "getItem" | "removeItem">,
  scope: string,
  now = Date.now(),
): GuestConversation | null {
  const key = guestConversationKey(scope);
  const raw = storage.getItem(key);
  if (!raw) return null;
  let value: GuestConversation | null = null;
  try {
    const data = JSON.parse(raw) as GuestConversation;
    if (raw.length * 2 <= MAX_GUEST_BYTES && data?.version === 1 && data.scope === scope
        && isConversationId(data.generation) && Number.isFinite(data.lastActivityAt)
        && data.lastActivityAt > 0 && now - data.lastActivityAt < GUEST_CHAT_TTL_MS
        && Array.isArray(data.messages) && data.messages.every((message) =>
          message && isConversationId(message.id) && ["user", "assistant"].includes(message.role)
          && typeof message.content === "string" && message.content.length <= 100_000
          && (message.sources === undefined || (Array.isArray(message.sources) && message.sources.every((source) => source && typeof source === "object")))
          && (message.followUpQuestions === undefined || (Array.isArray(message.followUpQuestions) && message.followUpQuestions.every((item) => typeof item === "string")))
          && (message.createdAt === undefined || (typeof message.createdAt === "string" && Number.isFinite(Date.parse(message.createdAt))))
          && (message.replyContext === undefined || (message.replyContext && typeof message.replyContext === "object"))
          && (message.sceneNavigation === undefined || (
            message.sceneNavigation && typeof message.sceneNavigation === "object"
            && typeof message.sceneNavigation.question === "string"
            && Array.isArray(message.sceneNavigation.destinations)
            && message.sceneNavigation.destinations.length >= 1
            && message.sceneNavigation.destinations.length <= 3
            && message.sceneNavigation.destinations.every((dest) =>
              dest && typeof dest === "object"
              && Number.isSafeInteger(dest.scene_id) && dest.scene_id > 0
              && typeof dest.scene_key === "string" && /^s(0|[1-9][0-9]*)$/.test(dest.scene_key)
              && typeof dest.scene_title === "string" && dest.scene_title.length > 0
              && typeof dest.reason === "string" && dest.reason.length > 0
            )
          ))
        )) value = data;
  } catch {
    // Invalid JSON is not a usable conversation; do not send it to the model.
  }
  if (!value) storage.removeItem(key);
  return value;
}

export function saveGuestConversation(storage: Pick<Storage, "setItem">, conversation: GuestConversation): void {
  const raw = JSON.stringify(conversation);
  if (raw.length * 2 > MAX_GUEST_BYTES) {
    throw new Error("Lịch sử khách vượt giới hạn lưu 1 MiB mỗi tour. Hãy bắt đầu cuộc trò chuyện mới.");
  }
  storage.setItem(guestConversationKey(conversation.scope), raw);
}

export function clearGuestConversations(storage: Pick<Storage, "length" | "key" | "removeItem">): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) if (key?.startsWith(GUEST_PREFIX)) storage.removeItem(key);
}

export function isConversationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function key(account: string, scope: string): string {
  return `heritage:conversation:${encodeURIComponent(account)}:${encodeURIComponent(scope)}`;
}

export function readConversationId(
  storage: Pick<Storage, "getItem">,
  account: string | null,
  scope: string,
): string | null {
  if (!account) return null;
  try {
    const value = storage.getItem(key(account, scope));
    return isConversationId(value) ? value : null;
  } catch {
    return null;
  }
}

export function saveConversationId(
  storage: Pick<Storage, "setItem" | "removeItem">,
  account: string | null,
  scope: string,
  id: string | null,
): void {
  if (!account) return;
  try {
    if (isConversationId(id)) {
      storage.setItem(key(account, scope), id);
    } else {
      storage.removeItem(key(account, scope));
    }
  } catch {
    /* Browser storage is optional; the in-memory conversation still works. */
  }
}

export interface ConversationHistoryOptions {
  id?: string;
  method?: "GET" | "DELETE";
  limit?: number;
  offset?: number;
  latest?: boolean;
  before?: string;
}

export interface ConversationHistoryDependencies {
  accessToken?: string | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

/**
 * Read/delete owned history. A conversation UUID alone is never authentication.
 */
export function requestConversationHistory(
  apiUrl: string,
  options: ConversationHistoryOptions,
  dependencies: ConversationHistoryDependencies = {},
): Promise<Response> {
  if (!dependencies.accessToken) {
    throw new Error("Bạn cần đăng nhập để xem lịch sử chat.");
  }
  if (options.id !== undefined && !isConversationId(options.id)) {
    throw new Error("Mã hội thoại không hợp lệ.");
  }

  const suffix = options.id ? `/${options.id}${options.method === "DELETE" ? "" : "/messages"}` : "";
  const query = new URLSearchParams();
  if (options.limit !== undefined) query.set("limit", String(options.limit));
  if (options.offset !== undefined) query.set("offset", String(options.offset));
  if (options.latest) query.set("latest", "true");
  if (options.before !== undefined) {
    if (!isConversationId(options.before)) throw new Error("Mốc lịch sử không hợp lệ.");
    query.set("before", options.before);
  }

  const queryString = query.toString();
  return (dependencies.fetchImpl ?? fetch)(
    `${buildApiUrl(`/chat/conversations${suffix}`, apiUrl)}${queryString ? `?${queryString}` : ""}`,
    {
      method: options.method ?? "GET",
      headers: { Authorization: `Bearer ${dependencies.accessToken}` },
      signal: dependencies.signal,
    },
  );
}
