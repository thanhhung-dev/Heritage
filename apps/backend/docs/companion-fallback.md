# Companion answers after missing evidence

With `CHAT_REQUIRE_SOURCES=false`, companion chat still searches the internal
repository and uses the existing Tavily fallback. Empty search results, disabled
web research or unavailable web research no longer immediately return the same
fixed missing-source message.

When both searches yield no usable evidence, the service makes one answer
generation with `retrieval_status=knowledge_fallback`, empty evidence and verified
viewing labels. The prompt permits general knowledge, asks the model to identify
uncertainty specific to the question and forbids invented current prices, opening
hours or unsupported historical relationships. It asks a clarification question
only when the requested object or detail is ambiguous.

If a grounded answer reports insufficient evidence and web lookup does not resolve
it, the service can make one additional knowledge fallback generation. The fallback
does not retry itself. Evidence-bearing prompts also instruct the model to answer
supported parts of a question rather than reject the whole question for one missing
detail. Existing limits on web lookup remain unchanged.

Model-only answers use the existing `conversation` outcome, empty `sources` and
`resolution_status=unverified`. They are not cached as grounded tour stories and
do not create suggested historical facts or follow-up questions. A model that
actually cannot answer can still return `insufficient_evidence`; its question-specific
explanation is preserved instead of replaced with the fixed message.

Invalid citations and incomplete GraphRAG relation bundles still fail the answer
gate. They do not promote the rejected text to a factual answer. Explicit strict
mode (`CHAT_REQUIRE_SOURCES=true`) retains its source requirement. No public request
or response schema changes are needed.

The empty-evidence path now includes an answer generation that was previously
skipped. A failed grounded answer can add one fallback inference. These paths may
take longer; general model knowledge can be inaccurate even with the prompt's
uncertainty instructions. Unit tests use mocked inference and do not measure live
model accuracy or latency.

`companion_knowledge_fallback` logs why the fallback starts; a separate
`knowledge_fallback` stage records the additional inference duration after a grounded
answer. Provider failures, invalid JSON and truncated output remain technical
errors, not missing-evidence answers.
