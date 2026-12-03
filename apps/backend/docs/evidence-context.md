# Evidence selection and prompt token budget

Retrieval keeps up to the caller's top-k complete in-scope passages (normally four,
or six for an overview). It no longer discards a passage because its text, or the
accumulated text of earlier passages, exceeds 4,800 characters. The reviewed-link
allowlist, content hash checks, artifact/area filters and retrieval ordering remain
enforced. This does not increase the OpenSearch candidate count or change its
similarity policy.

`compact_evidence` considers all of these passages before selecting relevant verbatim
excerpts. Its character budgets remain inexpensive selection targets (normally 1,800
characters for an answer, 3,000 for an overview). They are not the final context-window
safety check. A fact in a later passage or near the end of a long passage can now
participate in selection. Passage text and source metadata are never overwritten.

Before generation, the LLM adapter measures the complete templated prompt using the
serving model's tokenizer. This includes instructions, conversation history, the
question, evidence headers and selected excerpts. It reserves both the requested
output tokens and a safety margin:

```text
prompt tokens + requested output tokens + safety margin <= context capacity
```

Backend environment settings:

```dotenv
LLM_CONTEXT_TOKENS=4096
LLM_PROMPT_SAFETY_TOKENS=64
```

`LLM_CONTEXT_TOKENS` must not exceed the capacity allocated to a single request by the
inference server. The default matches the repository's single-slot llama-server and
embedded llama.cpp configuration. For embedded inference the model's actual `n_ctx()`
also caps the limit. No inference-server configuration is changed automatically.

If the prompt is too large, the adapter reselects evidence excerpts according to the
question and measures the resulting complete prompt again. It performs at most four
compaction attempts. It never shortens the original question, history or instructions
to make room. Citation aliases and the allowed citation schema are restricted to the
passage headers that remain in the fitted context. Source IDs returned to callers
retain their original identity. Required guide-story citations must still pass the
application's existing answer gate.

If fixed prompt content alone exceeds the budget, no cited excerpt fits, configuration
is invalid or tokenization fails, generation stops through the existing error path.
The adapter does not send an unchecked prompt or silently fall back to a character
estimate. Very long questions/history may therefore require the user to shorten the
request; this change does not introduce conversation summarization.

For `llama_server`, measurement calls `/apply-template` and `/tokenize` without running
model inference, with the same `enable_thinking=false` template setting as generation.
These endpoints must be reachable at `LLAMA_SERVER_URL`. They share request
cancellation with completion calls. A normal generation adds two HTTP calls;
oversized prompts need additional measurements, so actual end-to-end latency should
be measured on the deployed server. Each measurement has a five-second timeout;
explicit generation deadlines also cover measurements and completion together.

For `llama_cpp`, the counter selects the same handler as `create_chat_completion` and
uses the official handler's enclosed `chat_formatter`, including its BOS policy,
before calling the loaded model's tokenizer. Custom handlers that do not expose this
formatter fail closed. This integration requires compatibility with the installed
llama-cpp-python handler implementation; no tokenizer or model is downloaded.

Tests cover facts beyond the former character cap, long reviewed passages, complete
prompt overhead, Vietnamese tokenization costs, preserved questions/history, citation
aliases after compaction, both token-counter adapters and tokenizer failure. Model
relevance and deployment latency still require evaluation with real inference.
