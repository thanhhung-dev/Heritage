"use client";
import { useEffect, useState } from "react";
import { ragApi, type LibraryDocument } from "../../services/rag.service";

export function useDocumentStates(keys: string[], refresh?: unknown) {
  const serialized = JSON.stringify(keys);
  const [result, setResult] = useState<{ keys: string; rows: LibraryDocument[]; error?: unknown }>({ keys: "", rows: [] });
  useEffect(() => {
    const requested: string[] = JSON.parse(serialized), controller = new AbortController();
    if (!requested.length) { setResult({ keys: serialized, rows: [] }); return; }
    void ragApi.documentStates(requested, controller.signal).then(rows => { if (!controller.signal.aborted) setResult({ keys: serialized, rows }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ keys: serialized, rows: [], error }); });
    return () => controller.abort();
  }, [serialized, refresh]);
  return { loading: result.keys !== serialized, error: result.keys === serialized ? result.error : undefined,
    documents: result.keys === serialized ? result.rows : [] };
}

export function documentIndexLabel(document?: LibraryDocument, etag?: string) {
  if (!document) return "Not registered";
  if (etag && etag !== document.etag) return "R2 content changed";
  if (document.status === "indexed") return etag ? "Indexed" : "Indexed saved revision";
  return document.status === "uploaded" ? "Not indexed for this revision" : document.status;
}
