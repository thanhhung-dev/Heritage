# Passage reranking

OpenSearch hybrid search retrieves candidates in the existing area/artifact/reviewed-link
scope. An optional cross-encoder scores question–passage pairs before selecting the
passages sent to the LLM. This adopts the retrieve → rerank → top-k pattern from
`ngothanhnam0910/Vietnamese-Law-Question-Answering-system`; it does not copy its
additional retrievers or law-specific model weights.

The model is `BAAI/bge-reranker-v2-m3`, pinned to revision
`953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e`. The existing
`sentence-transformers` dependency provides `CrossEncoder`.

## Provision and enable

Reranking defaults to **disabled**. Provision the model in the same Hugging Face
cache used by the backend process before enabling it. For example, run this manually
in the backend's Python environment during image preparation, with network access:

```python
from sentence_transformers import CrossEncoder

CrossEncoder(
    'BAAI/bge-reranker-v2-m3',
    revision='953dc6f6f85a1b2dbfca4c34a2796e7dde08d41e',
    device='cpu',
    max_length=1024,
    trust_remote_code=False,
)
```

Cache files must remain readable by the runtime user. Chat requests use
`local_files_only=True` and never download missing weights. Model loading is lazy;
the first scoring call includes initialization time. Each backend process keeps its
own model, so provision memory for the configured worker count.

Configure the backend environment and restart it through the normal deployment process:

```dotenv
PASSAGE_RERANK_ENABLED=true
PASSAGE_RERANK_CANDIDATES=20
PASSAGE_RERANK_FILTER_SIMILARITY=true
PASSAGE_RERANK_BATCH_SIZE=4
PASSAGE_RERANK_MAX_LENGTH=1024
PASSAGE_RERANK_DEVICE=cpu
```

| Setting | Default | Meaning |
| --- | --- | --- |
| `PASSAGE_RERANK_ENABLED` | `false` | Enable scoring before context selection. |
| `PASSAGE_RERANK_CANDIDATES` | `20` | Maximum candidates scored, from 1 to 100. |
| `PASSAGE_RERANK_FILTER_SIMILARITY` | `true` | Retain the existing cosine/lexical candidate gate. |
| `PASSAGE_RERANK_BATCH_SIZE` | `4` | Scoring batch size, from 1 to 32. |
| `PASSAGE_RERANK_MAX_LENGTH` | `1024` | Maximum tokens per question–passage pair, from 1 to 8192. |
| `PASSAGE_RERANK_DEVICE` | `cpu` | Inference device supported by the installed runtime. |

CPU is the default to avoid implicitly allocating the LLM's GPU memory. Choose the
device, batch size and input length after measuring memory use and concurrent latency.
Scoring runs on one dedicated worker thread per process, outside the async event loop
and the shared embedding thread pool. Cancellation removes queued work; inference
already started cannot be interrupted and occupies that worker until it finishes.

## Similarity gate and evidence safety

The existing `PASSAGE_MIN_SIMILARITY=0.55` policy remains in place by default.
Reranking cannot recover a passage already excluded by that gate or absent from the
candidate pool. To evaluate retrieval without this gate, explicitly set
`PASSAGE_RERANK_FILTER_SIMILARITY=false` together with reranking enabled. This removes
the vector branch's minimum score and the post-search cosine/lexical gate for that
request. Area, artifact, embedding-model and reviewed-link filters still apply.
Changing this option has no effect when reranking is disabled.

Reranking changes ordering, not passage text or source identity. The existing caller's
top-k (for example, four passages in companion chat), reviewed content hashes and
citation gate remain enforced. All selected passages remain available to excerpt
selection; the final prompt is checked against a tokenizer-measured budget as described
in [Evidence context](evidence-context.md). Stored source scores remain
the OpenSearch scores; `retrieval_methods` additionally includes `cross_encoder_rerank`
for scored evidence. Scoring truncation can miss a fact late in a long passage even
though the full text remains available for context selection.

An empty reviewed-link allowlist still produces no local evidence. A model failure or
invalid score raises `RerankError` through the caller's existing retrieval error path;
it does not silently label the old ordering as reranked. Keep the citation gate:
reranking always produces an ordering, including when none of the candidates answers
the question. It does not establish factual support or resolve an ambiguous place.

## Verification and rollout

Targeted tests use mocked scores to check rank-20 recovery, scope/provenance filters,
top-k selection, stable ties, invalid scores, opt-out behavior and model-cache policy.
They do not measure real model relevance or latency. No reindex, embedding change,
database migration or public API change is required.

Before enabling for users, compare the existing pipeline with reranking on a labeled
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
