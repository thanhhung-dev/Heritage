"""Join a prebuilt GraphRAG index to retrieved passages. No LLM and no subprocess."""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
from collections import Counter, OrderedDict, defaultdict
from dataclasses import dataclass
from pathlib import Path

from apps.backend.shared.common.utils.text import strip_accents
from apps.backend.services.tour_passages import matches_reviewed_passage

_CACHE: dict[str, tuple[tuple[int, int], list[dict]]] = {}
_LIMIT = 8
log = logging.getLogger(__name__)
_RELATION = re.compile(
    r'\b(?:lien quan|quan he|gan voi|anh huong|lien he|tham gia|dong vai tro|'
    r'cha cua|me cua|con cua|vo cua|chong cua|do ai|ai xay|ai sang lap)\b'
)
_SNAPSHOTS: OrderedDict = OrderedDict()


def is_relation_question(question: str) -> bool:
    """Route explicit historical relations without another model call."""
    return bool(_RELATION.search(strip_accents(question).lower()))


@dataclass(frozen=True)
class RelationPath:
    """A bounded connection proposal, not a verified historical assertion."""

    passage_ids: tuple[str, ...]
    sources: dict[str, dict]
    edges: tuple[dict, ...]
    hint: str

    def matches(self, row: dict) -> bool:
        source = self.sources.get(str(row.get('id')))
        return bool(source and matches_reviewed_passage(row, source)
                    and hashlib.sha256(row['text'].encode()).hexdigest() == source['text_sha256'])


def _read_json(path: Path, limit: int = 16_000_000) -> tuple[bytes, dict]:
    if path.stat().st_size > limit:
        raise ValueError('Graph snapshot exceeds its runtime size limit.')
    content = path.read_bytes()
    payload = json.loads(content)
    if len(content) > limit or not isinstance(payload, dict):
        raise ValueError('Invalid graph snapshot object.')
    return content, payload


def _relation_snapshot(root: Path, area_id: str | None) -> tuple[list[dict], dict[str, dict]]:
    paths = [root / name for name in ('graph-index.json', 'source-manifest.json', 'index-ready.json')]
    fingerprint = tuple((p.stat().st_mtime_ns, p.stat().st_size) for p in paths)
    key = (str(root.resolve()), area_id)
    cached = _SNAPSHOTS.get(key)
    if cached and cached[0] == fingerprint:
        _SNAPSHOTS.move_to_end(key)
        return cached[1]
    index_bytes, index = _read_json(paths[0])
    manifest_bytes, manifest = _read_json(paths[1])
    _, ready = _read_json(paths[2], 64_000)
    if index.get('schema_version') != 2:
        raise ValueError('Relation retrieval needs a version 2 graph snapshot.')
    for name, content in (('graph-index.json', index_bytes), ('source-manifest.json', manifest_bytes)):
        if ready.get(name) != hashlib.sha256(content).hexdigest():
            raise ValueError('Graph snapshot changed after publication.')
    if not index.get('snapshot_id') or index['snapshot_id'] != manifest.get('snapshot_id'):
        raise ValueError('Graph index and manifest belong to different snapshots.')
    if area_id is not None and manifest.get('active_area_id') != area_id:
        raise ValueError('Graph snapshot is outside the active area.')
    sources = {}
    for source in manifest['documents'].values():
        if not all(isinstance(source.get(k), str) and source[k] for k in
                   ('content_hash', 'object_key', 'bucket', 'text_sha256')):
            raise ValueError('Graph source identity is incomplete.')
        if area_id is not None and source.get('active_area_id') != area_id:
            raise ValueError('Graph source is outside the active area.')
        identity = str(source['passage_id'])
        if identity in sources:
            raise ValueError('Graph source identity is ambiguous.')
        sources[identity] = source
    items = index['items']
    if not isinstance(items, list) or len(items) > 50_000:
        raise ValueError('Invalid or oversized graph index.')
    for item in items:
        ids = item.get('source_passage_ids')
        if not isinstance(ids, list) or not ids or any(str(i) not in sources for i in ids):
            raise ValueError('Graph item has incomplete source lineage.')
    result = (items, sources)
    _SNAPSHOTS[key] = (fingerprint, result)
    _SNAPSHOTS.move_to_end(key)
    while len(_SNAPSHOTS) > 8:
        _SNAPSHOTS.popitem(last=False)
    return result


def _name(value: str) -> str:
    return ' '.join(re.findall(r'[a-z0-9]+', strip_accents(value).lower()))


def find_relation_paths(question: str, *, active_area_id: str | None, max_sources: int) -> list[RelationPath]:
    """Find at most eight paths of one or two edges within one published snapshot."""
    enabled = {'true', '1', 'yes', 'on'}
    if (max_sources < 1 or not is_relation_question(question)
            or os.environ.get('GRAPHRAG_ENABLED', 'true').lower() not in enabled
            or os.environ.get('GRAPHRAG_RELATION_ENABLED', 'true').lower() not in enabled):
        return []
    roots = [root for area, root in configured_roots() if area == active_area_id]
    if not roots:
        log.info('graph_relation_skipped reason=no_scoped_snapshot')
        return []
    # Never connect paths across snapshots, even when roots contain the same names.
    try:
        items, sources = _relation_snapshot(roots[0], active_area_id)
        return _find_paths(items, sources, question, min(max_sources, 8))
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        log.warning('graph_relation_skipped reason=invalid_snapshot error_type=%s', type(error).__name__)
        return []


def _find_paths(items: list[dict], sources: dict[str, dict], question: str,
                max_sources: int) -> list[RelationPath]:
    titles = [item['title'] for item in items if item.get('kind') == 'entity'
              and isinstance(item.get('title'), str)]
    counts = Counter(_name(title) for title in titles)
    # UI labels locate the current view; they are not extra entities in the question.
    parts = re.split(r'\n(?:Khu|Cảnh đang xem|Điểm đang xem|Điểm đang chọn):\s*', question)
    blob = f' {_name(parts[0])} '
    matched = {name for name in counts if name and f' {name} ' in blob}
    if not matched and len(parts) > 1:
        # A deictic question can use the selected artifact/scene, then the area.
        for hint in reversed(parts[1:]):
            matched = {name for name in counts if name and f' {name} ' in f' {_name(hint)} '}
            if matched:
                break
    matched = {name for name in matched if not any(name != other and f' {name} ' in f' {other} '
                                                 for other in matched)}
    if not matched or len(matched) > 2 or any(counts[name] != 1 for name in matched):
        log.info('graph_relation_skipped reason=unresolved_entities')
        return []
    adjacency = defaultdict(list)
    for item in items:
        if item.get('kind') != 'relationship':
            continue
        left, right = _name(item['source']), _name(item['target'])
        if not left or not right or left == right or counts[left] != 1 or counts[right] != 1:
            continue
        # Retrieval can walk either way. The stored edge direction stays intact.
        adjacency[left].append((right, item))
        adjacency[right].append((left, item))
    start = min(matched)
    destination = next(iter(matched - {start}), None)
    frontier = [(start, (), frozenset({start}))]
    paths = []
    seen = set()
    for _ in range(2):
        following = []
        for node, edges, visited in frontier:
            for neighbor, edge in adjacency[node][:64]:
                if neighbor in visited:
                    continue
                chain = (*edges, edge)
                ids = tuple(sorted({str(i) for e in chain for i in e['source_passage_ids']}))
                if len(ids) > max_sources:
                    continue
                if destination is None or neighbor == destination:
                    signature = tuple(str(e['id']) for e in chain)
                    if signature not in seen:
                        seen.add(signature)
                        hint = ' '.join(dict.fromkeys(str(e[k]) for e in chain for k in ('source', 'target')))
                        paths.append(RelationPath(ids, {i: sources[i] for i in ids}, chain, hint))
                        if len(paths) == 8:
                            return paths
                if neighbor != destination:
                    following.append((neighbor, chain, visited | {neighbor}))
        frontier = following
    return paths


def complete_relation_citations(cited: set[str], evidence) -> bool:
    """A cited chain member requires citations to all of that chain's sources."""
    return all(not (cited & set(getattr(item, 'relation_group', ())))
               or set(item.relation_group) <= cited for item in evidence)


def evidence_relation_groups(evidence) -> tuple[tuple[str, ...], ...]:
    """Internal metadata; graph source bundles never depend on question keywords."""
    return tuple(dict.fromkeys(tuple(item.relation_group) for item in evidence
                               if getattr(item, 'relation_group', ())))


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
        clean.append({key: value for key, value in {**item, "source_passage_ids": passage_ids}.items()
                      if key != 'description'})
    _CACHE[key] = (fingerprint, clean)
    return clean


def graph_for_passages(passage_ids, *, active_area_id: str | None = None,
                       source_rows: list[dict] | None = None) -> list[dict]:
    """Edges whose entire lineage is inside the retrieved passage set."""
    selected = {str(item) for item in passage_ids if str(item)}
    if not selected or os.environ.get('GRAPHRAG_ENABLED', 'true').lower() not in {'true', '1', 'yes', 'on'}:
        return []
    roots = [root for area_id, root in configured_roots() if area_id == active_area_id] if active_area_id else []
    if not roots:
        roots = [root for area_id, root in configured_roots() if area_id is None]
    matched: list[dict] = []
    seen: set[str] = set()
    for root in roots:
        try:
            _, payload = _read_json(root / 'graph-index.json')
            eligible = selected
            ready_path = root / 'index-ready.json'
            hashed_index = ready_path.is_file() and 'graph-index.json' in _read_json(ready_path, 64_000)[1]
            if hashed_index and payload.get('schema_version') != 2:
                raise ValueError('A published relation index cannot be downgraded.')
            if payload.get('schema_version') == 2:
                items, sources = _relation_snapshot(root, active_area_id)
                verified = {str(row['id']) for row in (source_rows or ())
                            if str(row['id']) in sources and matches_reviewed_passage(
                                row, sources[str(row['id'])])
                            and hashlib.sha256(row['text'].encode()).hexdigest()
                            == sources[str(row['id'])]['text_sha256']}
                eligible = selected & verified
                items = [{k: v for k, v in item.items() if k != 'description'} for item in items]
            else:
                items = _load(root)
        except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            log.warning('graph_context_skipped reason=invalid_snapshot error_type=%s', type(error).__name__)
            continue
        for item in items:
            lineage = set(item["source_passage_ids"])
            item_id = str(item.get("id") or "")
            if not lineage or not lineage <= eligible or item_id in seen:
                continue
            seen.add(item_id)
            matched.append(item)
            if len(matched) >= _LIMIT:
                return matched
    return matched
