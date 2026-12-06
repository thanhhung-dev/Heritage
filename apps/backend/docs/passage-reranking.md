# Passage reranking

OpenSearch hybrid search retrieves candidates in the existing area/artifact/reviewed-link
scope. A cross-encoder scores question–passage pairs by default before selecting the
passages sent to the LLM. This adopts the retrieve → rerank → top-k pattern from
`ngothanhnam0910/Vietnamese-Law-Question-Answering-system`; it does not copy its
additional retrievers or law-specific model weights.

The model is `itdainb/PhoRanker`, pinned to revision
`cb3e1f155e71896fb7f6f1e0efbdab0e83e88f10`. `sentence-transformers`
provides `CrossEncoder`; `py-vncorenlp` and Java segment Vietnamese before scoring.

## Provision and enable

Reranking defaults to **enabled**, with the similarity gate **disabled**. Prepare
the pinned weights explicitly before starting the backend. Docker shares a persistent `reranker_cache` volume between the setup
service and backend. With the current backend image built, run:

```sh
docker compose --profile model-setup run --rm --no-deps reranker-prepare
```

This setup command downloads the pinned PhoRanker snapshot and VnCoreNLP word-segmentation
assets into the same persistent cache, then runs a scoring smoke test. It does not
start the database, LLM or backend. It requires network access, disk space and Java;
the backend image includes a JRE. Rebuild an old backend image through the normal
deployment process before running setup.

For a backend running directly in Python, use the same `PASSAGE_RERANK_CACHE_DIR`
for setup and runtime:

```sh
PASSAGE_RERANK_CACHE_DIR=/path/to/reranker-cache python -m apps.backend.ai.providers.reranker prepare
```

Cache files must remain readable by the runtime user. Startup and chat requests use
`local_files_only=True` and never download missing weights. When enabled, startup
loads the reranker and validates a finite scoring result before accepting requests.
Missing weights, segmentation assets or invalid inference stop startup and dispose the database engine.
Disabled reranking does not load the model. Each backend process keeps its own model,
so provision memory for the configured worker count.

Configure the backend environment and restart it through the normal deployment process:

```dotenv
PASSAGE_RERANK_ENABLED=true
PASSAGE_RERANK_CANDIDATES=10
PASSAGE_RERANK_FILTER_SIMILARITY=false
PASSAGE_RERANK_BATCH_SIZE=4
PASSAGE_RERANK_MAX_LENGTH=256
PASSAGE_RERANK_DEVICE=cpu
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `PASSAGE_RERANK_ENABLED` | `true` | Enable scoring before context selection. |
| `PASSAGE_RERANK_CANDIDATES` | `10` | Maximum candidates scored, from 1 to 100. |
| `PASSAGE_RERANK_FILTER_SIMILARITY` | `false` | Explicitly opt back into the legacy cosine/lexical candidate gate. |
| `PASSAGE_RERANK_BATCH_SIZE` | `4` | Scoring batch size, from 1 to 32. |
| `PASSAGE_RERANK_MAX_LENGTH` | `256` | Maximum tokens per question–window pair, from 16 to 256. Existing 1024 overrides must be changed before startup. |
| `PASSAGE_RERANK_DEVICE` | `cpu` | Inference device supported by the installed runtime. |
| `PASSAGE_RERANK_CACHE_DIR` | empty | Local Hugging Face cache directory; Docker fixes this to `/opt/models/reranker` in the shared volume. |

CPU is the default to avoid implicitly allocating the LLM's GPU memory. Choose the
device and batch size after measuring memory use and concurrent latency. VnCoreNLP
loads only from the prepared cache at runtime. For passages longer than the token
budget, a cheap lexical selection over overlapping windows picks at most two windows;
when no query tokens match, it picks the first and last. The model scores these pairs
and the passage takes its best window score. Passage text and citation identity remain
unchanged. This does not provide the model with 512 tokens of contiguous context.
Scoring runs on one dedicated worker thread per process, outside the async event loop
and the shared embedding thread pool. Cancellation removes queued work; inference
already started cannot be interrupted and occupies that worker until it finishes.

## Similarity gate and evidence safety

The default pipeline retrieves up to 10 hybrid candidates, reranks them and selects
the caller's top-k without the `PASSAGE_MIN_SIMILARITY=0.55` gate. Both the vector
branch's minimum score and the post-search cosine/lexical gate are bypassed.
Area, artifact, embedding-model and reviewed-link filters still apply.

The legacy gate is available only as an explicit override:
`PASSAGE_RERANK_FILTER_SIMILARITY=true`. Disabling reranking explicitly with
`PASSAGE_RERANK_ENABLED=false` also restores the legacy search path and its gate.
Reranking cannot recover a passage absent from the candidate pool.

Reranking changes ordering, not passage text or source identity. The existing caller's
top-k (for example, four passages in companion chat), reviewed content hashes and
citation gate remain enforced. All selected passages remain available to excerpt
selection; the final prompt is checked against a tokenizer-measured budget as described
in [Evidence context](evidence-context.md). Stored source scores remain
the OpenSearch scores; `retrieval_methods` additionally includes `cross_encoder_rerank`
for scored evidence. The two-window bound can still miss a fact without overlapping
query terms in the middle of a very long passage, even though the full text remains
available for context selection.

An empty reviewed-link allowlist still produces no local evidence. A model failure or
invalid score raises `RerankError` through the caller's existing retrieval error path;
it does not silently label the old ordering as reranked. Keep the citation gate:
reranking always produces an ordering, including when none of the candidates answers
the question. It does not establish factual support or resolve an ambiguous place.

## Verification and rollout

Targeted tests use mocked scores to check candidate recovery, scoped two-window scoring,
word segmentation, scope/provenance filters,
top-k selection, stable ties, invalid scores, opt-out behavior and model-cache policy.
They do not measure real model relevance or latency. No reindex, embedding change,
database migration or public API change is required.

Before rollout, compare the existing pipeline with reranking on a labeled
set of real Vietnamese questions. Include ticket prices, opening hours, follow-up
pronouns, area-level versus artifact-level questions, missing facts and neighboring
sites. Measure answer-bearing passage recall in candidates, recall after top-k and
context budgeting, valid citations, wrong-area answers, abstentions, memory and end-to-end
p50/p95 latency. Measure cold initialization separately from warm concurrent requests.
Compare retaining, lowering and disabling the similarity gate using the same set.

The `passage_selection` log and retrieval observation include `candidate_count`/
`candidates`, `selected_count`/`selected`, context size and rerank duration. A nested
`retrieval.rerank` observation isolates scoring. Disable with
`PASSAGE_RERANK_ENABLED=false` and restart to restore the previous selection path.

## Diagnosing insufficient evidence

A nonzero internal passage count does not establish that those passages answer the
question. The companion fallback log now records `reason` (including
`model_insufficient_evidence`), `internal_evidence_count` before web lookup,
`web_returned_count` after web grading, `web_evidence_count` retained in the combined
context and `evidence_count` total after context selection. These counts can differ
because context selection has its own budget.

`web_lookup_result` records counts without question text, API keys, URLs or source
content. Reasons distinguish `search_empty`, `search_filtered`,
`search_unavailable`, `extract_empty`, `extract_filtered`, `extract_unavailable` and
`available`. Inspect `url_rejected`, `subject_rejected`, `short_content` and
`excerpt_empty` to locate losses. `web_evidence_filter` then records counts before
and after the model grader. A separate `web_evidence_assessment_failed` warning
identifies invalid, truncated or unavailable grading rather than a relevance verdict.
`assessment_mode=provided` in `web_research_result` means `coverage` came from the
caller, not an independent coverage assessment.

These diagnostics preserve subject checks, excerpt limits and citation requirements.
Web research searches all public domains by default; `WEB_RESEARCH_DOMAINS` can
optionally restrict domains. See [Web research](web-research.md). Reranking can promote an answer-bearing candidate but cannot
supply a missing fact or guarantee that Tavily returns an acceptable source.
