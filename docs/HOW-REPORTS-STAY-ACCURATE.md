# How a report keeps its numbers right

**Who this is for:** anyone who reads a report pAIchart wrote from live data — a threat triage, a posture review, a digest, a project
health check — and wants to know why its numbers can be trusted, and what still needs a person. The sibling page for change packages
is [HOW-CHANGE-LEGS-STAY-ACCURATE.md](HOW-CHANGE-LEGS-STAY-ACCURATE.md).

## How a report pipeline works

A **report pipeline** reads your services and writes a report; it changes nothing on your systems. You give it a **brief** — the task
description, written with [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md) — and a `PIPELINE` task whose title ends with
`(protocol: artifact-synthesis)`, its protocol name ([PROJECTS-AND-SERVICES.md](PROJECTS-AND-SERVICES.md), section 4). A coordinating
agent then creates four agents, each starting when the one before it finishes:

1. **The Acquirer** makes the calls the brief names — for a security report, one call whose code returns every total, then the
   enrichment lookups — and passes on what the services returned. It runs only when the data lives in services; otherwise the pipeline
   starts at the Harvester.
2. **The Harvester** turns that data into findings: one per IP, per cluster, per control.
3. **The Writer** writes the report.
4. **The Reviewer** checks the report and ends with a fixed verdict: approved, or needs revision with its blocking items.

Two things hold the chain together:

- **A verbatim source block.** In the finished report it is the last section, "Source totals (as returned)", and every agent quotes
  from it, so the Writer quotes what the services actually returned and the Reviewer checks against the same text. It arrives one of
  two ways. A brief carrying the line `SOURCE DATA: platform-written` has the platform write it from the recorded service calls and
  show the same copy to every agent; no agent copies anything (since December 2026 — [How source data is checked](HOW-SOURCE-DATA-IS-CHECKED.md)).
  A brief without that line has to tell each agent to end its output with the data it was given, copied unchanged; that is an
  instruction in the brief, not a platform rule, and a brief with neither gets no source block.
- **Every-role rules, copied word for word.** A paragraph of the brief whose label says it applies to every role — for example
  `NUMBERS RULE (applies to every role): …` — is copied by the platform, unchanged, into each agent's system prompt, after the agent's
  own task brief there and under the line "Report Brief Rules (Platform-Copied)". The agent's message itself is left exactly as the
  coordinating agent wrote it, so its own instructions for how to end its answer still come last. The rest of the brief reaches an agent only as the coordinating
  agent rewrites it into that agent's task, so anything written another way can arrive shortened or not at all. The copy is taken when
  each agent first runs: editing the brief afterwards does not change it, and an agent can never edit a pipeline's brief. Nothing is
  copied if the rule paragraphs add up to more than 14,000 characters or fail the platform's injection check; the run then works as
  before, and its record says why.
- **How your brief reaches each agent.** No agent reads your brief directly. The coordinating agent reads it and writes each of
  the four agents its own task, in its own words. Each agent's prompt is then built from its role's instructions, that task, the
  previous agent's finished output (marked as reference data, not instructions) and, since 13 December, your labelled every-role
  paragraphs copied word for word into its system prompt. So a rule you label reaches every agent exactly as you wrote it; anything
  else in the brief, such as the steps, the code and the deliverable, reaches an agent only as the coordinator retold it. If a run
  surprises you, open the agent's own task to see what it was actually told.
- **One deliverable.** The Writer's report becomes the pipeline's `report.md`.

**A report pipeline has no approval gate.** The Reviewer's verdict is recorded on the pipeline task as its outcome (`approved` or
`needs-revision`), but the report is written either way. **Check the outcome before you use a report**: a report whose outcome is
`needs-revision` was refused, and its blocking items say why. The platform checks that outcome: `approved` is kept only when the Reviewer's own verdict
says approved, that verdict is about the current draft, the report is the draft the Reviewer judged, and every shortened value the draft
quotes (a value ending `...[+N chars]`, the mark the brief's code puts on a long value it cuts) is exactly a value the services returned. Otherwise the outcome is stored as
`needs-revision`, the report opens with "NOT RELEASED", and the reason is recorded on the task (`qualityGate.reportGate`). A refusal can itself be wrong (see "The report reviewer, and when it is
wrong" below); either way, nothing is released or acted on automatically. Any action a report suggests — containing an address,
changing a setting — is a person's decision.

## The problem this solves

AI agents copy a value they are given very reliably. They are much less reliable when they **work a number out**: counting a list,
adding, taking a percentage, ranking, or saying "most", "only" or "every day". A wrong number of that kind looks exactly like a right
one, and a reviewer reading the finished report cannot see the raw data it came from — so it can pass review.

We measured this on our own reports: every wrong number we found by hand was one an agent had worked out itself. Every number copied from
what a service returned was right.

## Prevention: the agent copies, it never works numbers out

- **The source computes.** Where a service can run code against its own data, the report's instructions send code that returns every
  number the report needs — totals, counts per group, first and last seen, time spans, repeating patterns — as named fields.
- **The hub computes, where the source cannot.** For services that only return raw data, the hub can count, group, rank and take the
  earliest or latest value over the service's complete answer, and return only the result. A service needs an administrator to switch
  this on for it ([PROJECTS-AND-SERVICES.md](PROJECTS-AND-SERVICES.md) § "Counting in the hub").
- **The platform decides by your rule table.** When a brief carries a `DISPOSITION SPEC`, the platform works out each IP's first
  matching rule from the services' recorded answers and writes the dispositions, containment candidates and email summary itself; the
  agents never apply the table or count their own suggestions ([WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md) § "Sections the
  platform writes").
- **pAIchart's own tools count.** Project and task listings state their real totals, say when a list is only one page of more, and state
  "0 of 0" when nothing matched — never "complete" when they are not.
- **One rule in the instructions:** every number in the report is a field a call returned. The agent quotes it; it never adds, ranks or
  summarises numbers itself, and it names items rather than counting its own suggestions. A summary only restates what is above it.
- **The instructions are checked before they ship.** A second reader looks for any place that invites an agent to work a number out,
  and a script flags wording such as "how many", "most" or "daily" in every prompt and brief.

## Detection: the platform checks the numbers after the run

- **Each number that names its field is checked against that field** in what the services actually returned. A copied number that does
  not match is flagged.
- **Numbers that name no field are listed.** They are the ones the rule forbids, so the list shows where to look.
- **Each agent's copy of the source data is compared with what the services returned.** Where a copy differs (a value changed, a field
  dropped, text decoded or shortened), the platform records where, for the operator. Reviewers do not see this yet; an approved report can
  still carry an altered source section, so check this record before relying on one.
- **Each shortened value a report quotes is checked against what the services returned.** A value marked `...[+N chars]` must be the
  returned value exactly; if the Writer's draft quotes one the services did not return, the report is not released
  (`quote-not-as-returned`). Re-run the report; a person decides.
- The other checks are recorded for the operator; they are measurements today, and are being validated on more runs before anything relies
  on them.

## A person still checks

- **An independent reviewer agent** checks the report against the evidence it carries before it is released.
- **Every suggested action is a suggestion.** Anything that changes a system — blocking an address, applying a fix — is a person's
  decision at an approval gate.

## The report reviewer, and when it is wrong

A report's reviewer works differently from a change leg's ([HOW-CHANGE-LEGS-STAY-ACCURATE.md](HOW-CHANGE-LEGS-STAY-ACCURATE.md)). It reads
the finished report and its "Source totals" section — not the raw service answers — and today it **also judges whether quoted values are
real**. Because it sees only the report, it can mistake one part of it for another and call a correct value "fabricated". In the
reports we audited in December 2026 this happened once in four runs: the values were all correct, and the platform's own number check
agreed with them, but the reviewer refused the report.

To check a refusal that says a value was invented or does not match:

1. **Find the value in the report's "Source totals (as returned)" section** — the verbatim data the report was written from.
2. **Read the platform's number check** for the run: `report-measures.json`, an operator file stored with the Writer's run (open it as
   that run's artifact; `agent.results` does not return it). A cited number it lists as matching was found in the returned data.
3. **If the reviewer was wrong, the report stays refused**; run the report again. Nothing a reviewer refuses is released.

This will tighten: the plan is for the report reviewer to be shown the platform's number check before it can claim a value was invented,
as a change leg's reviewer is shown its checks.

## What this cannot promise

- **A wrong source.** If a service returns stale or wrong data, the report repeats it faithfully. Reports say how fresh each answer is
  (for example "cached, fetched 23:43 UTC") so you can judge.
- **Comparisons with no single number** — a trend, "the busiest day", "the same time each night" — can only be quoted where the code
  returns them as fields; the rule forbids the agent forming them, and a slip of this kind is not yet caught automatically.
- **A wrong platform-written disposition.** The dispositions, containment candidates and email summary a brief's DISPOSITION SPEC
  produces are computed by the platform's code, which its tests check. The report reviewer is only a weak second check on them: in the
  lab it caught 3 of 9 deliberately wrong platform lines, and once accepted one because "the platform's section" said so.
- **A copy error in a number that names no field** is not caught automatically today. The next step is to have every number written
  with its field, so every number becomes checkable.

## What we measured

| Reports | Where the numbers came from | Wrong numbers found by hand |
|---|---|---|
| Early December triage runs | agents counted | 1 to 4 per report, one released |
| After the source computed the event numbers | code | 0 of about 20 |
| After the hub also computed the enrichment counts | code and the hub | 0 of 33 |
| Chat prompts rewritten the same way (triage, project health check, task audit) | code, the hub and pAIchart's own counts | 0 in the current versions (the triage prompt's first rewrite had 1 — "daily" for every second day — fixed by having the code return the gap between days) |

How to write instructions that work this way: [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md).

## Related

- [How the source data section is checked](HOW-SOURCE-DATA-IS-CHECKED.md) — a brief can have the platform write its source data itself.
- [A report pipeline or an AI chat](REPORT-PIPELINE-OR-CHAT.md) — when each is the right tool.

