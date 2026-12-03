import type { KnowledgeUploadTicket } from "./types";
import { API_BASE_URL } from "../../config/api";
import { buildApiUrl } from "../../lib/api";
import { getAccessToken } from "../../lib/auth";
import { adminToken } from '@/features/admin-auth/admin-session';
import { createMultipartUpload } from './multipart-transport';

export class R2TransferError extends Error {
  constructor(message: string, readonly status: number) { super(message); this.name = "R2TransferError"; }
}

export type UploadProgress = { loaded: number; total: number };
export type DirectUpload = (ticket: KnowledgeUploadTicket, file: File, signal: AbortSignal,
  onProgress: (progress: UploadProgress) => void) => Promise<void>;

/** Deliberately bypasses apiFetch: an Admin JWT must never reach object storage. */
export function createDirectUpload(createXHR: () => XMLHttpRequest = () => new XMLHttpRequest()): DirectUpload {
  return (ticket, file, signal, onProgress) => new Promise<void>((resolve, reject) => {
    const url = new URL(ticket.uploadUrl);
    if (url.protocol !== "https:" || url.username || url.password || ticket.method !== "PUT") {
      reject(new R2TransferError("The backend returned an invalid upload destination.", 0)); return;
    }
    if (Object.keys(ticket.requiredHeaders).some(name => /^(authorization|cookie|content-length|proxy-authorization)$/i.test(name))) {
      reject(new R2TransferError("The backend returned unsupported upload headers.", 0)); return;
    }
    if (signal.aborted) { reject(new DOMException("Upload cancelled", "AbortError")); return; }
    const xhr = createXHR();
    let settled = false;
    function cleanup() {
      signal.removeEventListener("abort", abort);
      xhr.upload.onprogress = null;
      xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = null;
    }
    function finish(error?: Error) {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error); else resolve();
    }
    function abort() { xhr.abort(); finish(new DOMException("Upload cancelled", "AbortError")); }
    xhr.onload = () => {
      // A previous immutable PUT can have succeeded even if its response was
      // lost. Both 2xx and 412 must be followed by backend completion/HEAD.
      if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 412) finish();
      else finish(new R2TransferError("R2 rejected the upload. Check the signed URL, headers and bucket CORS.", xhr.status));
    };
    xhr.onerror = () => finish(new R2TransferError("Upload connection failed. Check your network and the Admin origin in R2 CORS.", 0));
    xhr.ontimeout = () => finish(new R2TransferError("Upload timed out. Retry will first check whether the file reached R2.", 0));
    xhr.onabort = () => finish(new DOMException("Upload cancelled", "AbortError"));
    xhr.upload.onprogress = event => onProgress({ loaded: event.loaded, total: event.lengthComputable ? event.total : file.size });
    signal.addEventListener("abort", abort, { once: true });
    try {
      xhr.open("PUT", ticket.uploadUrl, true);
      xhr.withCredentials = false;
      xhr.timeout = 300_000;
      for (const [name, value] of Object.entries(ticket.requiredHeaders)) xhr.setRequestHeader(name, value);
      xhr.send(file);
    } catch {
      finish(new R2TransferError("The browser could not start this upload.", 0));
    }
  });
}

export const uploadDirect = createDirectUpload();

/** Raw-file upload to the authenticated API. No bearer token reaches R2. */
export function createBackendUpload({ baseUrl = API_BASE_URL, getToken = getAccessToken,
  createXHR = () => new XMLHttpRequest() }: {
    baseUrl?: string; getToken?: () => string | null; createXHR?: () => XMLHttpRequest;
  } = {}): DirectUpload {
  return (ticket, file, signal, onProgress) => new Promise<void>((resolve, reject) => {
    const token = getToken();
    if (!token) { reject(new R2TransferError("Sign in with an administrator account to upload.", 401)); return; }
    const serverPath = '/api/admin/r2/library?' + new URLSearchParams({ action: 'transfer', ticket: ticket.uploadId });
    if (ticket.uploadTransport === 'server' && ticket.uploadUrl !== serverPath) {
      reject(new R2TransferError('Invalid server upload destination.', 0)); return;
    }
    const destination = ticket.uploadTransport === 'server' ? serverPath : buildApiUrl(baseUrl, `/admin/knowledge/uploads/${encodeURIComponent(ticket.uploadId)}/content`);
    const url = new URL(destination, typeof window === 'undefined' ? 'http://localhost' : window.location.origin);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hostname.endsWith(".r2.cloudflarestorage.com")) {
      reject(new R2TransferError("The configured backend upload destination is invalid.", 0)); return;
    }
    if (signal.aborted) { reject(new DOMException("Upload cancelled", "AbortError")); return; }
    const xhr = createXHR(); let settled = false;
    function cleanup() {
      signal.removeEventListener("abort", abort);
      xhr.upload.onprogress = null;
      xhr.onload = xhr.onerror = xhr.onabort = xhr.ontimeout = null;
    }
    function finish(error?: Error) {
      if (settled) return;
      settled = true; cleanup();
      if (error) reject(error); else resolve();
    }
    function abort() { xhr.abort(); finish(new DOMException("Upload cancelled", "AbortError")); }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { finish(); return; }
      let message = "The server could not store this file. Retry will check the existing upload session.";
      try {
        const body: unknown = JSON.parse(xhr.responseText);
        if (typeof body === "object" && body !== null && "detail" in body && typeof body.detail === "string") message = body.detail;
      } catch { /* HTML/proxy failures use the safe generic message. */ }
      finish(new R2TransferError(message, xhr.status));
    };
    xhr.onerror = () => finish(new R2TransferError("Upload connection failed. Check your connection to the server and retry.", 0));
    xhr.ontimeout = () => finish(new R2TransferError("Upload timed out. Retry will check the existing session first.", 0));
    xhr.onabort = () => finish(new DOMException("Upload cancelled", "AbortError"));
    xhr.upload.onprogress = event => onProgress({ loaded: event.loaded, total: event.lengthComputable ? event.total : file.size });
    signal.addEventListener("abort", abort, { once: true });
    try {
      xhr.open("PUT", url.toString(), true);
      xhr.withCredentials = false; xhr.timeout = 300_000;
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
      xhr.setRequestHeader("Content-Type", new Headers(ticket.requiredHeaders).get("Content-Type") ?? "application/octet-stream");
      xhr.send(file);
    } catch { finish(new R2TransferError("The browser could not start this upload.", 0)); }
  });
}

const uploadBackend = createBackendUpload();
const uploadServer = createBackendUpload({ getToken: adminToken });
const uploadMultipart = createMultipartUpload(uploadDirect);
export const uploadKnowledgeFile: DirectUpload = (ticket, file, signal, progress) =>
  ticket.uploadTransport === 'multipart' ? uploadMultipart(ticket, file, signal, progress)
    : ticket.uploadTransport === 'server' ? uploadServer(ticket, file, signal, progress)
    : ticket.uploadTransport === "backend" ? uploadBackend(ticket, file, signal, progress)
    : uploadDirect(ticket, file, signal, progress);
