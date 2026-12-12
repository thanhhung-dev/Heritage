# Web research scope

Visit advice, including allocating 45 minutes to a visit, retrieves internal
evidence and requests web research before generating the answer. Web research is
requested even when internal evidence is available; advice does not wait for an
`insufficient_evidence` answer to trigger it. Mixed advice/factual questions use
the same path. Area boundaries, reviewed passage restrictions, `use_rag`, web
availability and evidence validation still apply. A failed web lookup must not
be presented as successful verification.

Current visitor information (opening hours, ticket prices and visit rules)
retrieves internal OpenSearch evidence first, including for pure visitor questions.
If no relevant evidence is found, or the answer model reports insufficient
evidence, web research supplements it. A question about the current scene may
retry within the same area without the scene hint before consulting the web;
a selected highlight never widens beyond its reviewed passage links. Explicit
requests to search the web still trigger research before answering. Visit advice
retains its separate internal-plus-web path above.

Tavily searches across the public web by default. The previous six-domain whitelist
is no longer applied to search results or extracted pages.

```dotenv
WEB_RESEARCH_DOMAINS=
```

An unset or empty value means unrestricted domains. The search request omits
`include_domains` in this mode. To intentionally restrict a deployment, provide a
comma-separated list, for example `WEB_RESEARCH_DOMAINS=vi.wikipedia.org`.
Subdomains of configured domains remain permitted. Restart the backend after
applying environment or code changes through the normal deployment process.

Public HTTPS URLs outside the old whitelist may now supply evidence. URL checks
still reject credentials, unsupported schemes or ports, missing hosts, literal
private/reserved IP addresses and local/internal hostnames. The backend delegates
page extraction to Tavily; it does not fetch arbitrary source URLs itself.

An accepted domain does not establish factual support. Source identity checks when
configured, extraction, relevant excerpt selection and per-source model grading
remain active. Final answers still require valid citations for grounded evidence.
Sources remain marked as web evidence not reviewed by HeritageGraph. Opening the
search scope does not guarantee every website can be indexed or extracted, or that
a returned page answers the question.

Tests use mocked search, extraction and grading. They cover default and empty
configuration, extraction from a new domain, omitted request restrictions, optional
domain restrictions, URL validation and rejection of irrelevant evidence.
