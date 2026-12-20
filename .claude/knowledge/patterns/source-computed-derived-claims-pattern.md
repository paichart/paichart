# Source-Computed Derived Claims — compute at the source, quote the field

**Confidence**: 85% ⚠️ EMERGING (four hand-audited runs + one canary, 8–10 Dec 2026; not yet a quarter of production use)
**Category**: Architecture (agent-facing text + platform compute)
**Added**: 2026-12-10 (pipeline-harness; Detection Showcase report pipelines → hub compute)
**Related**: `platform-derived-contract-field-pattern.md` (sibling: the platform derives a FIELD the agent would write; this
pattern removes NUMBERS the agent would form) · `facts-only-tighten-pattern.md` · Protocol 10 (facts vs verdicts) · Protocol 17
(source-backed report pipelines — the procedure that uses this pattern) · records `cline_docs/reviews/source-backed-roadmap-2026-12-09/`
(HAND-AUDIT.md is the evidence) and `cline_docs/reviews/hub-compute-service-2026-12-08/` (the hub `aggregate` build) · case study
`cline_docs/tutorials/CASE-STUDY-source-computed-claims.md` · user page `docs/HOW-REPORTS-STAY-ACCURATE.md`

---

## The pattern in one rule

**An agent never forms a number. Code at the source, or the hub, computes every count, ranking, N-of-M, span and superlative,
and returns it as a named field; the agent quotes the field.** Agents copy a returned value reliably and derive one unreliably —
and a reviewer reading the package cannot see the raw data the number came from, so it cannot catch the wrong one.

## What counts as a derived claim

Anything not present as a value in a returned field: a count of a list, a sum or difference, a percentage or ratio, a unit
conversion, a ranking or "rank N", "most / least / highest / widest", "only", "both", "none", "all", "the other N", "N of M", a
time span or "same hour", a repeating pattern ("every two days"), and any count of the agent's OWN judgements ("3 to contain").

## When to use

- An agent report (or any agent text a person acts on) states numbers about data it read from a service.
- A hand audit finds wrong numbers that no single source value contains — they were formed between reading and writing.
- A reviewer approved a report with a wrong number (a false release): the reviewer reads the package, not the raw data.
- You are reaching for "a stronger numbers rule" or "a better model" for the arithmetic.

## The two routes to a computed field

| The source… | Route | Example |
|---|---|---|
| runs code (`execute`) | send code that groups, counts, ranks and returns the derived values as fields | Cloudflare firewall events → `totals`, `clusters`, `activity`, `edge`, `extremes`, per-IP `first`/`last`/`spanSeconds` |
| has no code execution | the hub's call-time `aggregate` on `services.call` (opt-in per service row, `configuration.aggregate: true`, admin/seed only) | GreyNoise grouped by `observed`; AbuseIPDB ranked by `max:result.totalReports` |

Both return only the computed result, never the records it was computed from.

## How to apply it

1. **Inventory every number the deliverable asks for OR invites** — dashboard rows, email subjects, task titles, "the other N",
   correlations. Each becomes a returned field, or the text is reworded to NAME the items instead of counting them.
2. **Write the computation where the data is** (code or an aggregate spec), run it live through the hub before writing the text
   (read-only, free from cache), and test new logic against mock data with known answers.
3. **Put one rule in the text:** every number is a field a call returned; name the forbidden operations explicitly (addition,
   subtraction, percentage, ratio, unit conversion, hand count, ranking, superlatives, "only/both/none", N-of-M). Counts of the
   agent's own suggestions are never numbers — name the IPs.
4. **Say how to read the result**: a row's metric states its group (never add rows); M in "N of M" is a stated total; a null or
   `missing` group means "no value returned", never "benign"; a truncated list is named as truncated; a refused call ⇒ "not
   computed", never a hand count instead.
5. **Drop comparisons no field returns** (across two services, across IPs on an unaggregated field) — quote each item's own value.
6. **A cold second reader** checks the text before it ships (it finds the invited counts the author no longer sees), and a blind
   hand audit against the raw results checks the first runs.

## The evidence that earned it

Hand audits (blind, every derived claim recomputed from the Acquirer's raw results), triage report pipeline, 8–10 Dec 2026:

| Brief | Where numbers came from | Wrong derived claims |
|---|---|---|
| run 3 (showcase, 9 Dec) | agents counted | ≥ 1, **released** (APPROVED 90) — "4 of 9 recorded" formed in the Acquirer |
| replications 1–2 (9 Dec) | agents counted | 2 and 4 (reviewer blocked) |
| v3.1 (10 Dec) | code returned event counts | **0** of ~20 |
| v3.2 (10 Dec) | code; enrichment still hand-counted | 2 of ~60 — both a hand comparison across returned fields (a trend, a superlative); ~9 banned-but-true enrichment rankings |
| v4.2 canary (10 Dec) | code + 4 hub aggregates | **0** of 33; all 4 aggregates correct by hand recount |
| chat prompt v1.3.0 (10 Dec) | code + 5 hub aggregates | **1** — a summary's "daily" for an every-second-day schedule: a cadence no field stated; every quoted value and aggregate correct |
| chat prompt v1.3.1 (10 Dec) | code (+ cadence fields) + 5 hub aggregates | **0**; one banned-but-true count of the agent's own suggestions in the email summary |
| `pov_health_check` 3.0 (10 Dec) | platform counts (`pov.details` analytics, `task.list` totals) | **0**; the agent refused to turn "No tasks found" into a number — the platform now prints "0 of 0" |

The remaining defects were copy errors (one wrong hostname), which a reviewer CAN catch — the value is in the package.

A by-product: writing the computation into code exposed a bug in a shipped prompt's code (`first` taken from the 10 newest
event times, wrong for every IP with more than 10 events) — `threat_intel_edge_triage` v1.3.0.

## Anti-patterns

- **A stronger numbers rule without a field to quote.** Agents comply where a field exists and improvise where it does not —
  every remaining error sat exactly where no field existed (v1.3.0: the days were a field, the cadence was not).
- **Letting the reviewer catch it.** The reviewer sees the package, not the raw data; a plausible wrong count passes (run 3).
- **Counting the agent's own judgements** in a title or subject ("block 6 IPs"): name the items.
- **Wrapper labels as facts** (a service wrapper's `riskTier` / "high risk" message) — aggregate on the source field.
- **Hand-counting after a refused aggregate.** A refusal means "not computed".
- **Grouping by two keys when the claim needs one** (`['observed','classification']` invites adding rows for "2 observed") —
  group by exactly what the sentence states.
- **Aggregating an array field per item** (open ports per IP): refused `AGGREGATE_FIELD_NOT_SCALAR` — list, don't count.

## Prevention and detection — two different jobs

**Prevention is this pattern** (compute at the source, quote the field): it is what makes a report right. **Detection is the net** for
when prevention fails, and it is measure-only today — never a gate:

- `report-measures.json` (operator artifact on artifact-synthesis runs, hidden from agents):
  - `derivedClaims` **v2** (2026-12-11) reads agent prose wherever it sits — v1 skipped the "Source totals" appendix, where run 3's
    false release was typed (DERIVED-CLAIMS-APPENDIX-BLIND). It now LISTS such claims; it does not yet check "N of M" with no aggregate.
  - `reportNumbers` **v1** (2026-12-11, REPORT-NUMBER-CHECK narrow): every number that cites its field (`key: value`, a field-named
    column, an aggregate label) is looked up in the run's stored results (`match` / `mismatch`); every number that cites nothing is listed.
    Corpus (13 stored runs): precise on cited numbers; all 12 known-wrong numbers were UNCITED, so it can list them, not find them.
    In-sample: re-measure on ≥ 5 new stored runs before anything reads it.
- **The two jobs meet:** the checker's blind spot (uncited numbers) is exactly the habit prevention forbids. The next lever is to have
  every number written with its field, so every number is checkable and an uncited one is a violation in itself (register
  LAB-EVERY-NUMBER-CITES-ITS-FIELD, Protocol 16 lab).
- The standing check stays a blind hand audit row in HAND-AUDIT.md for each new brief or prompt version.
- What neither can catch: a wrong source (report freshness instead), and comparisons or trends with no single number (compute them as
  fields, e.g. `everyNDays`). User page: `docs/HOW-REPORTS-STAY-ACCURATE.md`.

## Extension (2026-12-19): copied opaque strings are bound by an exact-match platform fact

The same failure as numbers, for text: agents copy short meaningful values well and mangle long opaque ones (escaped request paths, user
agents), and a reviewer reading by eye cannot catch it. Canary 5b (2026-12-18) released two paths a Harvester shortened while keeping the
platform's `...[+N chars]` marker; the Reviewer wrote "quoted exactly as returned". Fix: the platform stamps `markedStringQuotes` (every marked
value an agent writes must end a string a recorded call returned) and the report gate refuses on a mismatch. Evidence before ship: replay over
54 stored report runs refused exactly one (5b, a true refusal), 0 false refusals; first live run (canary 6) 0 mismatches. Rule of thumb: when
an agent must reproduce a string it cannot understand, do not instruct harder — bind it to the recorded answer.
