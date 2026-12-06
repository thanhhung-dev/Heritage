# Web research scope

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
