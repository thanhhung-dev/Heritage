"""Join a prebuilt GraphRAG index to retrieved passages. No LLM and no subprocess."""
from __future__ import annotations

import json
import os
from pathlib import Path

_CACHE: dict[str, tuple[tuple[int, int], list[dict]]] = {}
_LIMIT = 8


def configured_roots() -> list[tuple[str | None, Path]]:
    roots: list[tuple[str | None, Path]] = []
    raw = os.environ.get("GRAPHRAG_AREA_ROOTS", "").strip()
    if raw:
        try:
            mapping = json.loads(raw)
        except json.JSONDecodeError:
            mapping = {}
        if isinstance(mapping, dict):
            for area_id, path in mapping.items():
                if isinstance(area_id, str) and isinstance(path, str) and path.strip():
                    roots.append((area_id, Path(path)))
    global_root = os.environ.get("GRAPHRAG_ROOT", "").strip()
    if global_root:
        roots.append((None, Path(global_root)))
    return roots


def _load(root: Path) -> list[dict]:
    index = root / "graph-index.json"
    if not index.is_file():
        return []
    stat = index.stat()
    key = str(root.resolve())
    fingerprint = (stat.st_mtime_ns, stat.st_size)
    hit = _CACHE.get(key)
    if hit and hit[0] == fingerprint:
        return hit[1]
    try:
        payload = json.loads(index.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return []
    items = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return []
    clean = []
    for item in items:
        if not isinstance(item, dict):
            continue
        ids = item.get("source_passage_ids")
        if not isinstance(ids, list) or not all(isinstance(value, (str, int)) for value in ids):
            continue
        passage_ids = [str(value) for value in ids if str(value)]
        if not passage_ids:
            continue
        clean.append({**item, "source_passage_ids": passage_ids})
    _CACHE[key] = (fingerprint, clean)
    return clean


def graph_for_passages(passage_ids, *, active_area_id: str | None = None) -> list[dict]:
    """Edges whose entire lineage is inside the retrieved passage set."""
    selected = {str(item) for item in passage_ids if str(item)}
    if not selected:
        return []
    roots = [root for area_id, root in configured_roots() if area_id == active_area_id] if active_area_id else []
    if not roots:
        roots = [root for area_id, root in configured_roots() if area_id is None]
    matched: list[dict] = []
    seen: set[str] = set()
    for root in roots:
        for item in _load(root):
            lineage = set(item["source_passage_ids"])
            item_id = str(item.get("id") or "")
            if not lineage or not lineage <= selected or item_id in seen:
                continue
            seen.add(item_id)
            matched.append(item)
            if len(matched) >= _LIMIT:
                return matched
    return matched
