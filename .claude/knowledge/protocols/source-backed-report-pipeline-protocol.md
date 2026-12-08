# Source-Backed Report Pipeline Protocol (Protocol 17) — PROVISIONAL

> **Status: PROVISIONAL (drafted 2026-12-08).** Built from the Detection Showcase runs (1 Dec, 8 Dec runs 1–2). Finalise after
> run 3 (triage + posture) and the weekly digest: either they come back approved with 0 unsupported numbers, or this text is
> corrected from what they show. Until then, every step below is the best current method, not a proven one.
>
> **Purpose**: the repeatable process for designing a report pipeline (`artifact-synthesis`) that reads live data from MCP
> services and hands a person facts to act on — threat detection, incident triage, posture review, any recurring digest.
> It says WHEN each step happens and what it must produce. The user-facing method is `docs/WRITING-A-REPORT-BRIEF.md`.
> **Owner**: pipeline-harness-specialist (coordination) · mcp-hub-specialist (sources, call gate, budgets) ·
> spec-authoring-specialist (the user guide and skeleton).
> **Evidence** (maintainers' records): `cline_docs/reviews/detection-showcase-2026-12-08/` (briefs) ·
> `cline_docs/follow-ups/artifact-synthesis-source-fidelity-plan-2026-12-01.md` (options A–D, levers L1–L4) ·
> `cline_docs/follow-ups/weekly-digest-brief-l1-2026-12-03.md` (the digest's run-by-run table).
> **Companions**: Protocol 16 (a change to the artifact-synthesis PROTOCOL TEXT itself goes through a lab — this protocol is
> about the task brief, which is the owner's text and needs no lab) · Protocol 10 (dispositions are suggestions; facts quoted).

## When it applies

- A new report pipeline whose brief names MCP sources (a new detection, triage, posture or digest report).
- A new source added to an existing one.
- A report pipeline refused by its Publication Reviewer twice for the same kind of reason.

Not for a report built from local records only (no Phase 0 acquisition): steps 0–1 have nothing to act on there.

## The failure classes this exists for

Seen in the Detection Showcase runs; expect every one in a new source-backed pipeline:

| Class | What happens | Step that removes it |
|---|---|---|
| Counting | an agent summarising data it holds produces a plausible wrong total; later agents carry it | 1 |
| Coverage counting | "all 8 checked" when one was — a count nobody thought of as a count | 2 (coverage table) |
| Hand-off loss | an agent whose role is to transform (Harvester) drops source fields despite "pass it on" | 2 (source block) |
| Domain trap | a field that misleads read literally (Cloudflare's legacy `waf: off` beside a working managed WAF) | 0, 1 (measured evidence) |
| Payload overflow | per-item lists exceed the hub's response cap and arrive `TRUNCATED` | 1 (shape the payload) |
| Shared budget | a free tier's daily limit spent by an earlier run thins the next run's enrichment | 4 (schedule) |
| Re-run collision | a re-run in the same project is halted by the duplicate guard, or reads the earlier run's results | 4 (fresh project) |

## The steps

**0. Source inventory (before any brief).** For each source: the tool and exact arguments; what it returns (fields, types,
size); its limits (rate, daily budget, retention window — Cloudflare Free keeps raw firewall events 7 days); what it cannot answer
(GreyNoise: IPv4 only); and its **traps** — any field whose literal reading is wrong. Write the traps down as domain notes.
Also note which source offers code execution (step 1 depends on it).

**1. Compute at the source.** Every number the report states — totals, per-group counts, clusters, "already contained?" — is
computed by code the source runs (today: `cloudflare-service` `execute`), and returned. Rules:
- one call, the code sent exactly as written in the brief; it obeys the hub's call gate (no template literals, no uppercase
  `$` variables, no admin-panel or dotfile paths in an argument);
- return measured evidence, not configuration flags, wherever a flag can mislead (block counts by source, not a WAF toggle);
- filter sensitive values in the code (no TXT values, tokens, private data are ever returned);
- shape the payload to fit the cap: cluster by stable keys, cap lists with a count of the rest.
- **Run it live through the hub before writing the brief** (read-only, $0); test new logic against mock data; syntax-check.
- If no source offers code execution, the counts cannot be removed from the agents yet — see register
  `HUB-COMPUTE-SERVICE`; until it exists, use L2/L3 from the source-fidelity plan and expect refusals.

**2. Brief skeleton.** The brief carries, in this order: objective · NUMBERS RULE (quote, never count; "not computed" when
absent) · the code block (sent exactly as written) · HANDOFF FORMAT (every role ends with `SOURCE BLOCK (verbatim)`; the Writer's
evidence appendix IS that block) · enrichment with budget rules (budget first, one batch, representative per cluster, never retry)
· ENRICHMENT COVERAGE (a table built from results; no "all", "every" or coverage counts in prose) · DOMAIN NOTES · the deliverable
shape, ending with the evidence appendix the reviewer checks against · read-only statement. Template: the user guide.

**3. Pre-spend checks.** The code block's live output is the one in the brief; the brief stored on the task hashes to the
reviewed file; the brief carries no stale task ids from an earlier project; the expected cost is said to the owner.

**4. Run in a fresh project.** One attempt per project; earlier attempts renamed (for example "(8 Dec drafts)") and kept as
evidence. Schedule around shared budgets and retention windows (a weekly digest runs a week after its baseline, with no
dependency — a dependency would start it the moment the baseline completes).

**5. On refusal: trace every hand-off before changing anything.** For each agent's stored output, check which fields of the
source block it carries and which numbers it states that the block does not support. Locate the agent where the defect started.
Fix the brief at that point — never by asking the reviewer to see more (correlation dressed as corroboration). Record the run in
the pipeline's run table.

**6. Accept on evidence.** A pipeline is "ready to show" after consecutive approved runs with 0 numbers unsupported by the
source and a complete evidence appendix. Provisional threshold: **2 consecutive**. Until then, a refused draft is corrected by a
person against the raw results (and said to be), never presented as the pipeline's own output.

## Changing the platform instead

When the same brief rules have held across several pipelines, the HANDOFF FORMAT, ENRICHMENT COVERAGE and NUMBERS RULE belong in
the artifact-synthesis protocol text and role guidance, so every run gets them without the brief saying so. That is a text change
to what agents read: Protocol 16 (pre-registered lab), a series cut, golden cells for artifact-synthesis first.
