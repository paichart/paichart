# Report probes — free shape checks on a report pipeline's source (operator tooling)

`cloudflare-edge-shape.js` — run through the hub (no LLM cost) before a report canary, or daily:
`services(action:'call', targetService:'cloudflare-service', tool:'execute', arguments:{ code: <the file's text> })`.
It returns **facts about shape only — no IPs, paths or other values**: zone count and fields present; event count and whether the
1,000 limit was hit; per-field missing counts and unexpected types for the ten fields the triage adapter reads; whether rulesets are
reachable. Anything in `missingFields`, `typeIssues` or `errors` means Cloudflare's answer changed shape: stop before spending on a canary.
`clientAsn` is expected as a string (Cloudflare returns it as a string today); a change to number is reported in `typeIssues`.
Register: PATH-QUOTE-FIDELITY ship; design `cline_docs/reviews/source-adapters-2026-12-17/DESIGN-PARAMETERS.md`.
