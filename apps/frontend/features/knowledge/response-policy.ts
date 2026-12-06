import { ApiError } from "../../lib/api";
import type { KnowledgeCompletion, KnowledgeDownload, KnowledgeFile, KnowledgeFolder, KnowledgeObject,
  KnowledgePreview, KnowledgeUploadRequest, KnowledgeUploadTicket } from "./types";

function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function size(value: unknown): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= 0; }
function timestamp(value: unknown): value is string { return typeof value === "string" && Number.isFinite(Date.parse(value)); }
function fail(): never { throw new ApiError("The backend returned an unexpected knowledge response. Refresh and try again.", 503); }
function secureUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password; } catch { return false; }
}

export function isKnowledgeFile(value: unknown): value is KnowledgeFile {
  return record(value) && typeof value.key === "string" && value.key.length > 0
    && typeof value.name === "string" && value.name.length > 0 && size(value.size) && timestamp(value.lastModified);
}

export function checkedObject(value: KnowledgeObject, key?: string): KnowledgeObject {
  if (!isKnowledgeFile(value) || typeof value.bucket !== "string" || !value.bucket || (key !== undefined && value.key !== key)
      || typeof value.contentType !== "string" || typeof value.etag !== "string" || !value.etag
      || !record(value.metadata) || !Object.values(value.metadata).every(item => typeof item === "string")) fail();
  return value;
}

export function checkedPreview(value: KnowledgePreview, key: string): KnowledgePreview {
  if (!record(value) || value.key !== key || value.contentType !== "text/plain; charset=utf-8"
      || typeof value.content !== "string" || !size(value.size) || typeof value.etag !== "string"
      || new TextEncoder().encode(value.content).length !== value.size) fail();
  return value;
}

export function checkedTicket(value: KnowledgeUploadTicket, request: KnowledgeUploadRequest): KnowledgeUploadTicket {
  if (value?.uploadTransport === 'server') {
    const path = '/api/admin/r2/library?' + new URLSearchParams({ action: 'transfer', ticket: value.uploadId });
    if (!value.uploadId || value.objectKey !== request.folder + request.filename || value.method !== 'PUT'
      || value.uploadUrl !== path || !timestamp(value.sessionExpiresAt) || value.expiresIn <= 0 || value.expiresIn > 900
      || !Number.isFinite(value.expiresIn) || !record(value.requiredHeaders)
      || Object.keys(value.requiredHeaders).length !== 1 || value.requiredHeaders['Content-Type'] !== request.contentType) fail();
    return value;
  }
  if (value?.uploadTransport === 'multipart') {
    if (!value.uploadId || value.objectKey !== request.folder + value.uploadId + '-' + request.filename
      || !timestamp(value.sessionExpiresAt) || !value.multipart || !Number.isSafeInteger(value.multipart.partSize)
      || value.multipart.partSize < 5 * 1024 * 1024 || value.multipart.partCount !== Math.ceil(request.size / value.multipart.partSize)) fail();
    return value;
  }
  if (!record(value) || typeof value.uploadId !== "string" || !value.uploadId
      || value.objectKey !== request.folder + value.uploadId + '-' + request.filename || value.method !== "PUT"
      || !secureUrl(value.uploadUrl) || typeof value.expiresIn !== "number" || !Number.isFinite(value.expiresIn)
      || value.expiresIn <= 0 || value.expiresIn > 900 || !timestamp(value.sessionExpiresAt)
      || !record(value.requiredHeaders) || !Object.values(value.requiredHeaders).every(item => typeof item === "string")) fail();
  if (value.uploadTransport !== undefined && value.uploadTransport !== "direct" && value.uploadTransport !== "backend") fail();
  const headers = new Headers(value.requiredHeaders);
  if (headers.get("Content-Type") !== request.contentType
      || ["Authorization", "Cookie", "Content-Length", "Proxy-Authorization"].some(name => headers.has(name))) fail();
  return value;
}

export function checkedCompletion(value: KnowledgeCompletion, uploadId: string): KnowledgeCompletion {
  if (!record(value) || value.uploadId !== uploadId || value.status !== "stored") fail();
  checkedObject(value.object);
  return value;
}

export function checkedDownload(value: KnowledgeDownload, key: string): KnowledgeDownload {
  const local = typeof value?.downloadUrl === 'string' && /^\/api\/admin\/r2\/library\?action=fetch&ticket=[A-Za-z0-9_.%-]+$/.test(value.downloadUrl);
  if (!record(value) || value.key !== key || !(local || secureUrl(value.downloadUrl)) || typeof value.expiresIn !== "number"
      || !Number.isFinite(value.expiresIn) || value.expiresIn <= 0 || value.expiresIn > 900) fail();
  return value;
}

export function checkedFolder(value: KnowledgeFolder, parent: string, name: string): KnowledgeFolder {
  if (!record(value) || value.prefix !== parent + name + "/" || value.name !== name) fail();
  return value;
}
