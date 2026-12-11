# Services that run code or free-form queries

Some services you connect to pAIchart take a **program or a query** as their input and run it against your systems. This page
explains why that kind of service needs more care than others, what pAIchart does about it today, what it does not do yet, and
what you can do. Read it before you let a report pipeline or an agent use such a service.

## Which services this is about

A service is in this group when one of its tools takes **free-form code or query text** and runs it. Examples:

- a code-mode service that runs a script against an account (for example Cloudflare's Code Mode service, whose `execute` tool runs
  JavaScript against your Cloudflare account, and whose `search` tool also takes code);
- a database tool that runs SQL you pass it;
- a log or SIEM tool that runs a query language (SPL, KQL, Lucene);
- a metrics tool that runs PromQL;
- a GraphQL or raw-API passthrough tool;
- any shell or script tool.

A service whose tools take **fixed, structured arguments** — for example a lookup tool that takes a list of IP addresses — is not in
this group. Its author decided what it does; an agent only chooses the values. Those services are covered by the controls described
in [SECURITY.md](SECURITY.md) and [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md).

## Why these services need care

With a code-running tool, **the agent decides what logic runs against your system**. That is what makes these services useful — one
call can compute exact totals, so agents quote numbers instead of counting them (see
[HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md)) — and it is also the risk:

- **An agent can write its own code.** A report brief can give the agent one reviewed program to send. Nothing in pAIchart today
  stops the agent sending a different one. In our own runs, agents copied the brief's code exactly every time they were given it,
  but in early runs they also wrote extra queries of their own when the brief did not tell them not to.
- **The data an agent reads can try to steer it.** A security report reads text that outsiders choose — request paths, user agents,
  log lines. pAIchart neutralises known injection patterns in that text before an agent reads it, but no filter is perfect. An agent
  that holds a code-running tool and is steered by that text could run a query nobody reviewed.
- **What that query can do is limited only by the credential.** If the service's credential can read everything, so can the
  query. If it can write, so can the query.

## What pAIchart does today

- **Output guard.** Untrusted text a connected service returns is neutralised before an agent reads it
  (`CONNECTED_OUTPUT_SANITIZE_ENABLED`, on in `.env.example`). See [SECURITY.md](SECURITY.md) § The two output guards.
- **Call checks.** Every service call goes through one gate that refuses some dangerous patterns in the arguments. This is a speed
  bump, not a boundary: a determined query can be written without those patterns.
- **A record of what ran.** Each agent run stores a `result.json` file whose `toolCalls` list holds every tool call with the arguments
  the agent sent — including the full code. Open it as the run's artifact (`fetch` with the artifact id that `agent.results` lists). The hub's own call log in your database also keeps the full code of
  every call.
- **Long code is not repeated back.** When a call carries a code argument longer than 1,000 characters, the result shows the code's
  sha256 and length instead of repeating the code; the service still receives the full code, and both records above keep it. This
  keeps long reports from running out of reading space.
- **Briefs that say "one call".** The report-brief method ([WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md)) puts one reviewed
  block of code in the brief and tells the agent to make exactly one call with it. This is an instruction to the agent, not a rule the
  platform enforces.

## What pAIchart does not do yet

- It **does not refuse** an agent's own code on a code-running service.
- It **does not store approved queries** for agents to call by name, and it does not record, as a fact on a run, which approved query
  produced a report's numbers. You can check the code in the run's record by hand.
- It **does not check** that a service's credential is read-only. It takes the credential you give it.

A design for stored, approved queries — called by name, recorded on every run, with a per-service setting to refuse or record an
agent's own code — exists and will be built when a customer needs it. This page will change when it ships. See
[KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

## What you can do

1. **Give the service a read-only credential, scoped to what the report needs.** One account, read permissions only. This is the
   control that limits everything else. Check the credential's permissions yourself; pAIchart cannot.
2. **Do not offer write-capable code tools to report pipelines.** If a service can change your systems, keep it out of report
   pipelines and agent runs.
3. **Put the reviewed code in the brief and tell the agent to make one call with it.** Run the code once yourself through the hub
   first (see [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md)).
4. **Check what ran.** After a run, open the Acquirer's `result.json` artifact and compare the code in its `toolCalls` with the code in
   your brief. An extra or different code call is worth reading.
5. **Prefer structured tools where they exist.** A lookup tool with fixed arguments, plus the hub's `aggregate` counting (see
   [HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md)), gives exact numbers without handing an agent a code-running tool.
6. **Keep the output guard on** (`CONNECTED_OUTPUT_SANITIZE_ENABLED=true`).

A person working with the hub directly in chat can still write and run their own code on these services. That is how you develop and
test a query before putting it in a brief.
