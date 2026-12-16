# How the source data section is checked

**Who this is for:** anyone who runs a pAIchart report pipeline, and anyone deciding whether to trust the reports it writes. It
explains the report's last section, "Source totals (as returned)": where it comes from, what the platform checks before a report is
released, and what it still cannot promise. For how the report's numbers are kept right, read the companion page
[HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md). For the security properties behind it, read [SECURITY.md](SECURITY.md).

## What it is, and how to switch it on

A report pipeline reads your services and writes a report. Its last section shows the data the services returned, so you can check
every quoted value against it. Until now the agents carried that data themselves: each one retyped it into its own answer and passed
it on. We found the copies drifting: a value changed, a field dropped, or a pointer to the data written in place of the data.

With this feature the **platform** writes the section instead. A report brief switches it on with a line of its own:

```
SOURCE DATA: platform-written
```

The line must appear once, exactly as written, on its own line. A brief without it works exactly as before. A brief that carries it
twice is treated as switched on but broken: its report is not released.

**Why the switch is in the brief, not in the agents' settings or the platform's defaults:**
- **The brief and the switch must change together.** A brief written for the old way tells its agents to copy the source data. Switching
  the feature on under such a brief would give the agents contradictory instructions, so a brief opts in only once it has been rewritten
  for it (see [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md)).
- **Each report type is turned on and tested on its own.** Several kinds of report share the same agents; a default would switch them all
  at once, including ones nobody has tested.
- **Agents cannot change it.** A pipeline's brief is locked against its agents, and the platform reads it again when the report is
  finished, so the switch is one no agent can flip.

Once enough report types have been converted and proven, the platform may make this the default for report pipelines, with briefs opting
out instead. That would be announced as a change in its own right.

## What the platform guarantees

- **The section comes from what the services actually returned.** The platform builds it from its own record of the service calls
  the run made, not from any agent's copy. It also writes the coverage table (which service answered for which IP) from the same
  record.
- **Every agent sees the same data.** The agents that read the data, write the report and review it are all shown that one rendering
  of the source data, so the reviewing agent judges the draft against the same data the writing agent was given.
- **A report is released only if every agent that wrote or judged it saw exactly the data the report carries.** The platform takes
  a fingerprint of the source data each agent was actually sent and compares it with the section it places in the report. If any
  fingerprint is missing or differs, or the platform cannot read its own record, the report opens with **NOT RELEASED** and the
  reason is recorded on the task. A check that cannot be made counts as a failure, never as "nothing wrong".
- **Only the platform's own registered services are shown.** A call to a service a user registered is named in the section, marked
  "not shown (not a platform-registered service)", and none of its answer is shown.

## The checks, in plain words

- **Fingerprint match.** As above: what each agent was shown, what the platform recorded sending, and what the report carries must
  be the same bytes.
- **Reserved section headings.** "Source totals (as returned)" and "SOURCE BLOCK (verbatim)" belong to the platform. If an agent
  writes its own section under either heading, the platform removes it and places its own. A heading made to look like one of them
  is recorded as a security event.
- **Copies under any other heading.** The platform also looks for blocks of data anywhere else in each agent's output that match a
  recorded service answer, and records what it finds for the operator. This is a measurement today; it does not refuse a report.
- **Service answers are data, not instructions.** Text in a service's answer can be written by an attacker — a request path, a user
  agent string. Every answer is shown inside a wrapper that tells the agents it is reference data, and any attempt in the text to
  close that wrapper is neutralised. Service names, tool names, labels and IP addresses printed around the answers must match a strict
  format; anything else is printed as a placeholder (`[service]`, `[tool]`, `[label]`) or, for something sent as an IP that is not
  one, counted and not shown. The platform marks where its own data begins with a code the agent before it could not have known, so
  a fake "source data" block written by an agent cannot pass for the real one.
- **Size limits.** Each service answer is stored up to 50,000 characters, and the whole section is limited to 80 KB. An answer that
  was cut when it was stored is shown as "not shown", never in part, and the agents treat any value from it as "not computed". A
  section over the limit is not shown to the agents at all, and the report is not released.
- **The code the run sent.** For the first call, which runs code against the source's own data, the section shows a fingerprint of
  the code the agent sent and whether it is the same as the code in the brief. This is shown for you to read; on its own it does not
  refuse a report.
- **No truth claim.** The section says plainly that the platform did not check whether what the services say is true.

## The top-10 rule (threat triage)

The threat triage brief that uses this feature gives full detail and enrichment (the reputation lookups) for **10 IPs**: first any
IP from the previous containment list that came back this period, then the busiest of the rest. Every other IP is listed in a compact
table, each marked "not enriched — outside the 10 enriched IPs". Every list that grows with the week shows its first rows plus a
count of the rows left out, so a shortened list is never mistaken for the whole.

Why: the reputation services check at most 10 addresses per call; a report about hundreds of addresses is not readable; and the
data must fit the size limits above, so the report is complete rather than cut off in a busy week. This rule lives in the brief's
own code, not in the platform; a brief of your own sets its own limits ([WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md)).

## How it was proven before shipping

- **Nothing else moved.** The platform's checks were replayed over about 4,000 stored tasks before and after the change, and every
  recorded result was byte-for-byte the same. The final report each of 772 stored pipelines would get was also replayed: unchanged.
  The release decision on every stored report was replayed too: no outcome changed.
- **Large and hostile weeks.** The triage brief's code was run on synthetic weeks of up to 1,000 events and 600 IPs, including a
  deliberately hostile week where every text field was long and full of quote marks, backslashes and non-ASCII characters. Every
  case fit within the stored-answer limit.
- **An independent security review tried to break it.** It found two ways hostile text could have escaped the "data, not
  instructions" wrapper — an address list the agent sent and a tool name, neither of which went through the strict format — plus
  a way an agent could fake a source data block, and a case where a failed step could have switched the release check off. All four
  were fixed and the review re-run before the feature could be switched on; it found no path where a mismatch, a missing record or
  a failed read releases a report.
- **The attacks are re-run on every build.** Automated tests replay each of those attacks, each with a control showing the test
  would fail if the protection were removed.

## What it cannot promise

- **That the services' data is true.** If a service returns stale or wrong data, the section shows it faithfully. The report says
  how fresh each answer is so you can judge.
- **That the writing agent's prose is correct.** The section guarantees the data; it does not judge what the report says about it.
  The reviewing agent and the platform's number checks still do that
  ([HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md)), and any action a report suggests is a person's decision.
- **More approved reports, on its own.** It makes reports safer — the data you check against is the data the services returned —
  and cheaper: about a quarter of each run's agent output was spent retyping the data. But in the runs so far, most
  refusals were about what the prose says (four of five), so this does not by itself make reports approved more often.
- **A brief edited during a run is refused, not trusted.** The release check reads the brief when the report is finished. If a person
  with write access removes the switch line after the agents have started, the report is not released; agents cannot edit a
  pipeline's brief.
