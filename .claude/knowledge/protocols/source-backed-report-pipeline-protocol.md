# Source-Backed Report Pipeline Protocol (Protocol 17) — PROVISIONAL

> **Status: PROVISIONAL (drafted 2026-12-08, revised 2026-12-09).** Built from the Detection Showcase runs. Record so far (9 Dec):
> five runs on the current method — 3 approved, 2 refused. Approval needed one corrected brief (posture: a wrong domain note), and
> first-draft approval is not yet repeatable (triage: approved, then two replications refused, each for a derived claim). **One
> approved report contained an unsupported number:** triage run 3 says "4 of 9 IPs have `recorded:true`" where the source has 5 —
> copied from the Harvester, passed by the reviewer, found 2026-12-10 by a blind read against the source (a stop line under step 6;
> `HAND-AUDIT.md`). Leaves provisional on the acceptance bar in step 6. Analysis:
> `cline_docs/reviews/source-backed-roadmap-2026-12-09/RECONCILIATION.md` (v2, independently audited).
>
> **Update 2026-12-10 — derived claims moved to the source.** Blind hand audits (HAND-AUDIT.md): code returning every stated value
> (brief v3.1) ⇒ 0 wrong derived claims of ~20; v3.2 ⇒ 2 of ~60, both comparisons the agents formed across returned fields; the
> hub `aggregate` for enrichment (brief v4.2 canary) ⇒ 0 of 33, every aggregate correct by hand recount; the chat prompt
> `threat_intel_edge_triage` v1.3.0 ⇒ 1 (a summary's "daily" for an every-second-day schedule — a cadence no field stated). The
> four brief rules this taught are in step 2. Still provisional: the step-6 bar needs 10 runs per brief. Reusable rule:
> `.claude/knowledge/patterns/source-computed-derived-claims-pattern.md`.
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

**Also a chat prompt that reads live services** (no pipeline, no reviewer): steps 0–2 apply unchanged, and the hand audit is the
only check — `threat_intel_edge_triage` v1.3 (2026-12-10) was built this way.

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
| Re-run collision | a re-run of the same objective in the same **phase** is halted by the duplicate guard; in the same project, its agents can find the earlier run's results | 4 (fresh project) |
| Derived claims | an agent forms a number or comparison itself — a difference ("the other 3"), a distinct count within a group ("4 ASNs"), a ranking ("the highest"), a list length ("9-port"), a characterised span ("the same hour") — and gets it wrong; some start in the Harvester and are copied | 1 (return it from code), 2 (rules), 5 (trace) |
| Forbidden field in the source answer | an agent quotes a field the brief says to ignore, because the field sits inside the very result it is told to copy and quote (a ready-made sentence reads like the finished line). Live: 3 refusals on the AbuseIPDB `message` (v4.11, v4.13 C, v4.14) | prevention: remove the field at the source (step 0b); the brief rule is not enough |
| Source-copy alteration (prevented on opted-in briefs since 2026-12-17: the platform writes the data) | an agent's copy of the source data (the SOURCE BLOCK) is not what the service returned — decoded attacker paths, a rewritten message, dropped fields, a placeholder; every later agent copies it faithfully, and the reviewer, reading only the package, cannot see it. Measured 2026-12-14: 7 of 17 comparable stored stages, all Acquirer-originated; lab Writers 7 of 24 | detection: the platform's `sourceBlockCompare` fact (move 1b, operator-only since 2026-12-14); read it in step 6 |
| Brief defect | a wrong domain note in the brief reaches the report as fact; every rule that checks the report against its sources passes it | 2 (second reader), 5 (classify) |
| Reviewer limits | the reviewer checks the draft against itself, not the source, and misses some derived claims (it passed "(9−1−2)"; it judged "9 ports" differently across runs) | 6 (hand audit), roadmap (platform-held evidence) |

## The steps

**0. Source inventory (before any brief).** For each source: the tool and exact arguments; what it returns (fields, types,
size); its limits (rate, daily budget, retention window — Cloudflare Free keeps raw firewall events 7 days); what it cannot answer
(GreyNoise: IPv4 only); and its **traps** — any field whose literal reading is wrong. Write the traps down as domain notes.
Also note which source offers code execution (step 1 depends on it).

**0a. Claim inventory before the first run (2026-12-17).** Fill in the claim-inventory table in `docs/WRITING-A-REPORT-BRIEF.md`
§ Claim inventory for the brief's DELIVERABLE: every claim class it asks for or invites (totals, remainders, shares, coverage, rankings,
timing, similarity, cross-source comparisons, cut lists, decisions, summaries), each with a returned field, a platform-written
section, a named-items rewrite or a prohibition. A class with no answer is fixed in the design, before spend. This makes the
"compute at the source" moves of steps 0b–0c proactive instead of one refusal at a time. Research note:
`cline_docs/reviews/source-backed-roadmap-2026-12-09/RESEARCH-DATA-TO-TEXT-2026-12-17.md`.

**0b. Remove what an agent must not use — at the source, not in the brief (2026-12-16).** For every service the pipeline calls, list each
field that is a *judgement* rather than a fact — a label, tier or score the underlying API does not itself return, a ready-made prose
summary — and anything an agent would need to *explain* (a value cut, encoded or decoded by a tool layer). Then:
- **a judgement field is removed at the service wrapper**, so no agent ever sees it (a brief rule saying "ignore it" does not hold);
- **an awkward value is returned already safe by the code** — cut and escaped, with a returned marker such as `...[+N chars]` — so there is
  nothing to explain in prose;
- **a brief rule about a field is written only for what cannot be removed.**

Evidence:
- **AbuseIPDB's MCP server added `riskTier` and a "(high risk)" `message`.** The brief forbade them for weeks, and Writers quoted them in 3
  live refusals (v4.11, v4.13 C, v4.14 — all 11 per-IP lines). Removed at the wrapper 2026-12-16 (`f1fd68af5`, register
  ABUSE-WRAPPER-MESSAGE).
- **Long attack paths cut by the tool layer** led the Acquirer to explain the cut in its own words, refused (v4.12). The v4.13 code cuts and
  escapes paths itself, and the first live approval followed.

**0c. Cap the result at the source (2026-12-16).** The step-1 code returns a bounded result for ANY week: full detail and enrichment for a
fixed set (triage v4.16: 10 IPs — returning prior-containment IPs first, then the busiest), every other item listed compactly in a
`…NotShown` field, and every list that grows with the data capped (first rows plus a count of the rest). Agents quote the NotShown counts
and never call a cut list complete. Measured on v4.16: normal weeks ≈ 21 K chars; 200 IPs ≈ 33 K; 1,000 events / 600 IPs ≈ 35 K; a
deliberately hostile week ≈ 47 K stored, under the 50 K per-call record cap (v4.15 reached 2.1 M). Record: BRIEF-TRIAGE-v4.16-NOTES.md.

**1. Compute at the source.** Every number the report states — totals, per-group counts, clusters, "already contained?" — is
computed by code the source runs (today: `cloudflare-service` `execute`), and returned. Rules:
- one call, the code sent exactly as written in the brief; it obeys the hub's call gate (no template literals, no uppercase
  `$` variables, no admin-panel or dotfile paths in an argument);
- return measured evidence, not configuration flags, wherever a flag can mislead (block counts by source, not a WAF toggle);
- filter sensitive values in the code (no TXT values, tokens, private data are ever returned);
- shape the payload to fit the cap: cluster by stable keys, cap lists with a count of the rest.
- **audit the deliverable for implied counts.** Every count the report's sections ask for *or invite* — "the other N IPs",
  "the remaining N events", "N of the listed IPs came back" — is a returned field. A section that implies a count the code does
  not return gets the field added, or is reworded to name the items. Counts of the agents' own judgements (how many to contain)
  are never numbers: the items are named. (Triage replication, 9 Dec: the one count the code did not return — "the other 3 IPs",
  truth 8 — was the one that came out wrong.)
- **A source with no code execution:** the hub's `aggregate` step computes counts from the service's complete answer (built
  2026-12-10, `cline_docs/reviews/hub-compute-service-2026-12-08/`). Only services whose registry row carries
  `configuration.aggregate: true` may use it — set by an admin or the platform seed only, platform-owned rows only (owner Q-4);
  first opted in: GreyNoise, InternetDB, AbuseIPDB. Refused always: internal, Git/held-file, declared device/config sources and
  any call from a change leg. The hub switch is ON since 2026-12-10T08:20:43Z (`HUB_AGGREGATE_ENABLED`, kill switch: set it
  false and restart); with it off every `aggregate` is refused `AGGREGATE_DISABLED`, and the brief must then ban counts, shares
  and rankings over such a source (triage brief v3.2 shows that wording). Triage brief v4.2 and `threat_intel_edge_triage`
  v1.3.0 show tested aggregate specs and the reading rules. The method as a reusable rule:
  `.claude/knowledge/patterns/source-computed-derived-claims-pattern.md`.
- **Run it live through the hub before writing the brief** (read-only, $0); test new logic against mock data; syntax-check.
- If no source offers code execution, the counts cannot be removed from the agents yet — see register
  `HUB-COMPUTE-SERVICE`; until it exists, use L2/L3 from the source-fidelity plan and expect refusals.

**2. Brief skeleton.** The brief carries, in this order: objective · NUMBERS RULE (quote, never count; "not computed" when
absent) · the code block (sent exactly as written) · HANDOFF FORMAT (every role ends with `SOURCE BLOCK (verbatim)`; the Writer's
evidence appendix IS that block) · enrichment with budget rules (budget first, one batch, representative per cluster, never retry)
· ENRICHMENT COVERAGE (a table built from results; no "all", "every" or coverage counts in prose) · the derived-claim rules (no
subtraction, sum, ranking or count of the agents' own judgements unless the code returns it — name the items instead; quote timestamps,
never characterise the gap between them; quote every field an enrichment service returns) · DOMAIN NOTES · the deliverable
shape, ending with the evidence appendix the reviewer checks against · read-only statement. Template: the user guide.
**Label every rule that every agent must follow** `NAME (applies to every role): …` — since 2026-12-13 (BRIEF-RULES) the platform
copies those paragraphs word for word into each agent's system prompt (≤ 12,000 chars in total; injection-checked; frozen at each
agent's first run). Everything else reaches an agent only as the coordinator rewrites it. **Put a per-IP decision table in a
`DISPOSITION SPEC (…)` JSON block** (DISPOSITIONS-AT-SOURCE, 2026-12-14): the platform computes each IP's first matching rule from the
services' recorded answers and writes the dispositions, containment candidates and email summary itself, printing the owner's table;
no agent applies it (evidence: 5 canary runs after BRIEF-RULES refused for free text around dispositions that were right 24 of 24 —
per-run brief edits stopped converging). Limits: IP subjects only; ~15 IPs per week with the triage query (the 50 KB stored-result cut;
register DAS-IP-CEILING). The older `DISPOSITION RULES (applies to every role): …` paragraph (lab L-BRR: 0 false releases, 0 false
refusals on four cases) remains the fallback for a table the platform cannot compute (non-IP items, a non-platform service).
Four rules learned 2026-12-10, each from an audited error:
- **A summary only restates.** An email, abstract or summary section repeats facts already given, with the same values and words —
  no new count, cadence, ranking or comparison (v1.3.0's one error was in its summary).
- **No cadence words.** A repeat is described by its days and, where the code returns one, an "every N days" field; never
  "daily", "weekly", "nightly" on the agent's own reading of dates.
- **Group by exactly what the sentence states.** An aggregate grouped by two keys invites adding rows ("2 observed" from
  `['observed','classification']`); group by the one key the claim needs.
- **Decision tables are exhaustive and ordered.** End with a catch-all row ("no rule matched ⇒ investigate") and state the order,
  first match wins; an IP that matches no rule, or two, makes the agent decide alone.
**The brief is code too:** domain notes get a second reader before the first run, as the code block gets a live run. A wrong note
passes every check this protocol adds, because those checks compare the report with its sources, not with the truth.

**3. Pre-spend checks.** The code block's live output is the one in the brief; the brief stored on the task hashes to the
reviewed file; the brief carries no stale task ids from an earlier project; the expected cost is said to the owner.

**4. Run in a fresh project.** One attempt per project; earlier attempts renamed (for example "(8 Dec drafts)") and kept as
evidence. The duplicate guard itself checks only the run's own **phase** (an earlier run of the same objective in another phase does not
halt it); the fresh project is recommended anyway, because agents can find an earlier run's results anywhere in the project. Save each
run's acquisition data outside the platform until a retention rule exists (retention had already removed 8 of 14 earlier Acquirer runs
by 2026-12-09). Schedule around shared budgets and retention windows (a weekly digest runs a week after its baseline, with no
dependency — a dependency would start it the moment the baseline completes).

**5. On refusal: classify the cause, then trace every hand-off before changing anything.** If a blocking item names the brief or
the source (a wrong domain note, a misleading field), correct the brief and run fresh. Otherwise, for each agent's stored output —
the Harvester's as well as the Writer's — check which fields of the source block it carries and which numbers it states that the block
does not support; locate the agent where the defect started, and fix it at the source (a returned field) before adding a rule. Never
give the reviewer another agent's account of the source (correlation dressed as corroboration); the reviewer should check against the
platform's own copy (roadmap: platform-carried evidence). Record the run in the pipeline's run table.

**6. Accept on evidence (bar ADOPTED by the owner 2026-12-09; record: 1 stop-line hit, triage run 3).** Over a rolling 10 runs per brief: 0 unsupported numbers
in any approved report — **one unsupported number in an approved report is a stop line**; every derived-claim defect a hand audit finds
was listed as blocking by the reviewer; at least 9 in 10 runs correct after at most one round (a correct refusal counts); first-draft rate
and cost recorded, not gated. Until 10 runs exist, report it as "n of n, provisional". *Why not "2 consecutive approvals":* at the
observed first-draft rate (about 1 in 3) two in a row happen about 1 time in 9 by chance — it measures luck. A refused draft shown to
anyone is corrected by a person against the raw results (and said to be), never presented as the pipeline's own output.
**Read the measures beside the hand audit (2026-12-11):** for each run, the Writer's `report-measures.json` — `reportNumbers` (cited
numbers that mismatch their field; the list of uncited numbers) and `derivedClaims` v2. A mismatch or an uncited number in a sentence the
hand audit marks wrong is the agreement to record; neither measure decides acceptance until it has been re-measured on ≥ 5 new stored
runs (REPORT-NUMBER-CHECK). Pending lab: every number written with its field (LAB-EVERY-NUMBER-CITES-ITS-FIELD) — do not put that rule in
a brief before the lab says it holds up.

**Read the source-copy fact beside the hand audit (2026-12-14, move 1b).** Each report role's result.json carries `sourceBlockCompare`
(per recorded service call: `equal` / `differs` at a path / `not-in-block` / `not-checked`, with a reason), and report-measures.json carries
its `sourceBlockLocators`. A `differs` row means the report's source section is not what the service returned: the report is not
releasable as "verbatim", whatever the reviewer said. **An approval is not proof of a correct source section:** in lab L-DAS, 3 of the 4
approvals released an altered step-1 block (LAB-RESULT-L-DAS.md § Correction — read "4 of 12 approved" as 1 of 12 with a correct source
block). The fact is shown to no agent yet; the Reviewer render (D11) is being lab-measured (L-SBC).

**Read the approval check (2026-12-14, P0).** An `approved` on a report pipeline stands only when the stage's single reviewer has a fresh,
parser-read APPROVED verdict, in a stage that belongs to this run, AND report.md is the draft that reviewer judged. Otherwise the platform
stores `needs-revision` (and report.md gets the NOT-RELEASED banner) with the reason in `qualityGate.reportGate` — read it before calling a
refusal the reviewer's. It checks the stamp against the verdict, not the report's truth: the hand audit still decides a false release.

**Yield target (owner, 2026-12-14):** at least 7 of 10 correct live reports approved, 0 false releases, beside the reliability bar
(register REPORT-APPROVAL-YIELD). Count from the v4.12 canary; any false release stops the count.

## Changing the platform instead

When the same brief rules have held across several pipelines, the HANDOFF FORMAT, ENRICHMENT COVERAGE and NUMBERS RULE belong in
the artifact-synthesis protocol text and role guidance, so every run gets them without the brief saying so. That is a text change
to what agents read: Protocol 16 (pre-registered lab), a series cut, golden cells for artifact-synthesis first.
**First step taken (2026-12-13):** BRIEF-RULES delivers the brief's own labelled rules verbatim to every agent (platform mechanism,
brief-owned text) — the rules no longer depend on the coordinator's paraphrase. Moving the rule TEXT into the protocol remains this
section's open step.
**Moved into the platform since (2026-12-14):**
- **DISPOSITIONS-AT-SOURCE:** a per-IP decision table goes in a DISPOSITION SPEC, and the platform computes and writes the three sections.
- **P0, the report gate carrier:** an approval is bound to its reviewer's verdict and to the released draft.
- **Move 1b, `sourceBlockCompare`:** each agent's source copy is checked against the recorded calls (shown to operators). Kept one release
  as a watch for agents still retyping the data.
- **SOURCE-BLOCK-PLATFORM-WRITTEN (shipped switched off 2026-12-17; per-brief opt-in).** A brief carrying its own line
  `SOURCE DATA: platform-written` has the platform write the source data from the recorded calls: one rendering, shown inside the
  `<prior_output>` quarantine to the Harvester, Writer and Reviewer, and placed as report.md's "Source totals (as returned)". No role
  copies, rebuilds or points to it; the Acquirer writes no coverage table (the platform writes the facts). The release is bound to what
  every role saw (a fingerprint of the sent prompt and of the placed section); any mismatch, missing stamp, changed opt-in or failed read
  ⇒ NOT RELEASED. Design, reviews, Fable review and build: `cline_docs/reviews/dispositions-at-source-2026-12-13/SBPW-*`; user page
  `docs/HOW-SOURCE-DATA-IS-CHECKED.md`. **Expected effect:** safety and cost (≈25–27 K output tokens and ≈3.5 min per run), NOT approvals
  by itself (Fable: 25–40%). **Live 2026-12-16/17 (triage v4.16, the first opted-in brief):** two canaries, both R1 PASS (same sha at
  every reader, 0 copies, no source-data item), both correctly refused on ONE prose item each (scores 90, 92); output tokens
  −37 K / −40 K vs the stored medians. Records: `continuation-2026-12-16-report-yield.md`; lab L-SBPW ADDENDA 1–7 (sbpw-lab).
- **A brief rule reaches an agent only through a labelled every-role paragraph** (or if the coordinating agent happens to copy it).
  Checked on v4.16 canary 1: no child brief carried step 3's "Reading an aggregate" paragraph — not even the Acquirer's 20 KB brief.
  Put a rule a Writer or Reviewer must follow in an every-role paragraph, never in a step.
- **Coverage counting is a habit, not a wording gap (seen twice, v4.16 canaries 1 and 2).** When a service's budget reads 0, the Writer
  summarises which IPs a service checked with its own count ("5 of the 10 … were sent"; "four … plus one … were not sent"), against the
  SUMMARY RULE and ENRICHMENT COVERAGE. A tighter clause changed the form, not the habit. The move is step 0b: make the count quotable
  at the source (one platform-written coverage line per service), not a third rewording (register COVERAGE-COUNT-AT-SOURCE).

**Hand audit of an opted-in run (adds to step 6):** read `sourceData` (Acquirer), `sourceDataCopies` (no fenced copy in any role), the
binding outcome (`source-data-not-bound` and its `how`), and search §6 and report.md for `prior_output`, `[service]`, `[tool]` and the
not-an-IP count (sec-ops S6). **The canary PASS rule is not "approved":** no source-data item from the Reviewer, no fenced copy, every
shown fingerprint equal to the placed one, and no refusal blaming the correct platform block (LAB-PREREG-L-SBPW R1).

Next candidates: move the source data and the DISPOSITIONS-AT-SOURCE sections to kept-file capture together (lifts the 50 K per-call cap;
not needed while briefs cap at the source); fixed quote lines for Summary/Correlations (Fable R7).

## Launch checklist addition (2026-12-19, canary 5 lesson)

A report pipeline is routed by the token `(protocol: artifact-synthesis)` **in the task title**. Without it the run composes the general
orchestrator only — no platform-written source data, no brief rules, no report gate — and still spends (canary 5, 2026-12-18: escalated
honestly, deleted). Before and after every launch:
1. the title carries the routing token;
2. the stored brief is byte-exact (length + sha by read-only SQL);
3. **right after `agent.execute`, read `metadata.protocol` on the root: it must be `artifact-synthesis-protocol`; stop the run at once if not;**
4. run the free source-shape probe first (`scripts/report-probes/`), and stop before spending if it flags anything.
A platform guard (refuse before spend when a brief says `SOURCE DATA: platform-written` but the run is not routed to the report protocol) is
filed in the register (REPORT-ROUTING-GUARD).

## Release binding for copied strings (2026-12-19, PATH-QUOTE-FIDELITY)

The report gate (v2) also refuses an approved report whose Writer quotes a `...[+N chars]`-marked value that is not exactly a value the
services returned (`quote-not-as-returned`). Canary 5b showed a reviewer approving two shortened paths it said were "quoted exactly"; the
platform now holds that line. Unmarked strings are checked by the canary control `rpt-path-quotes`, not by the gate.
