# A report pipeline or an AI chat: which to use

You can connect pAIchart's services to an AI client (Claude Desktop, for example), call a few of them, and ask for an analysis. That is
quick, and the answer is often mostly right. A **report pipeline** does the same job a different way: one written brief, four agents with
one job each, and checks the platform runs before anything is released. This page says what each is good for, so you can choose.

Related: [HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md) (how a report's numbers are kept right),
[HOW-SOURCE-DATA-IS-CHECKED.md](HOW-SOURCE-DATA-IS-CHECKED.md) (how the source data in a report is checked),
[WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md) (how to write a brief).

## Use a chat when

- **You are exploring.** One question leads to the next, and you want the answer in seconds.
- **The answer is for you, now.** Nobody else will act on it, and you can check it yourself.
- **You need a follow-up.** "Why that IP?", "show me its paths": a chat is better at the conversation around a result.

## Use a report pipeline when

- **The numbers have to be right without you re-checking them.** In a chat, the model reads the data and counts, ranks and groups it
  itself, and that is where mistakes come from: a miscount, a tie that is not there, a "most" that is not the most. In a pipeline
  built this way, every count, rank, tie and time span is computed by code at the source and returned as a field, and the agents only
  quote it (see [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md) for how a brief does this).
- **The decisions should follow your rules, the same way every time.** A chat decides each item afresh. A pipeline applies the rule table
  in your brief (for example, "contain when the threat-intel service says malicious and the abuse score is 75 or more"), and the
  platform itself writes the decision sections from the services' recorded answers.
- **Someone should check the work, and the checker should be checked.** In a chat, the model that wrote the analysis is the one telling
  you it is right. In a pipeline, a separate reviewing agent checks every number and word against the source data, and the platform
  releases the report only if that approval is current and about this exact draft. Otherwise the report opens with "NOT RELEASED" and
  the reason.
- **You need a record.** Every service call, the exact data each agent was given, and every platform check are stored, so you can show
  later why a decision was suggested.
- **It runs regularly.** A brief written once runs the same way every time it is launched; the person's job becomes reading a checked
  report and approving a list.
- **Enrichment has limits to respect.** A brief can make one call per service rather than one per item, respect a service's daily
  budget, and record which service checked which item.

## What a pipeline costs, honestly

- **Time and money.** A run takes about 20–25 minutes and costs a few dollars in model usage; a chat answer takes seconds.
- **Strictness.** The reviewing agent refuses a report for small wording slips as well as wrong facts, so some correct reports are
  returned for revision. A refusal is the pipeline working, not failing: in the runs so far, every outcome was correct, and none
  released a wrong report. Making correct reports pass more often is ongoing work.
- **A person still decides.** A pipeline suggests; it never applies a change. Any action, such as blocking an address, is a person's
  decision.

## In one line

A chat saves effort on the first look. A report pipeline saves effort on trusting the result and on doing it again next week.
