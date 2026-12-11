# How a report keeps its numbers right

**Who this is for:** anyone who reads a report pAIchart wrote from live data — a threat triage, a posture review, a digest, a project
health check — and wants to know why its numbers can be trusted, and what still needs a person. The sibling page for change packages
is [HOW-CHANGE-LEGS-STAY-ACCURATE.md](HOW-CHANGE-LEGS-STAY-ACCURATE.md).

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
- These checks are recorded for the operator; they are measurements today, and are being validated on more runs before anything relies
  on them.

## A person still checks

- **An independent reviewer agent** checks the report against the evidence it carries before it is released.
- **Every suggested action is a suggestion.** Anything that changes a system — blocking an address, applying a fix — is a person's
  decision at an approval gate.

## What this cannot promise

- **A wrong source.** If a service returns stale or wrong data, the report repeats it faithfully. Reports say how fresh each answer is
  (for example "cached, fetched 23:43 UTC") so you can judge.
- **Comparisons with no single number** — a trend, "the busiest day", "the same time each night" — can only be quoted where the code
  returns them as fields; the rule forbids the agent forming them, and a slip of this kind is not yet caught automatically.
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
