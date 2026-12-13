# Writing a report brief for live data

**Status: provisional (2026-12-08).** This method comes from a series of security report runs. It will be confirmed or corrected
by the next ones; the steps are the best current practice, not a guarantee.

**Who this is for:** anyone writing the brief for a report pipeline (protocol name `artifact-synthesis`) that reads live data from MCP services
and hands a person facts to act on: a threat triage, an incident summary, a posture review, a weekly digest. How to create and run
the pipeline itself is in [PROJECTS-AND-SERVICES.md](PROJECTS-AND-SERVICES.md), section 4.

## Why a brief needs more than a description of the report

A report pipeline runs four agents in turn: one fetches the data, one extracts the findings, one writes the report, one reviews
it. When the brief only describes the report, the same things go wrong again and again:

| What goes wrong | Example |
|---|---|
| **An agent miscounts.** A model summarising a few hundred records writes a plausible total that is wrong, and every later agent repeats it. | "7 of 8 IPs" when the data said 6 |
| **A count nobody thought of as a count is wrong.** | "all 8 were checked by every source" when one source checked only one |
| **Data is lost between agents.** The agent that extracts findings rewrites the data and drops the parts it did not need, so the writer cannot show its evidence. | the reviewer refuses: "period and totals not available" |
| **A field means something other than it says.** | a security setting reads "off" while the protection it names is working |
| **A result is too big.** A list of every item exceeds the hub's response limit and arrives cut short. | one scanner tried 132 different paths |
| **A free tier runs out.** A daily lookup limit spent by an earlier run leaves the next run with little. | 2 lookups left of 10 |

The reviewer catches most of these and refuses the report, which is the right outcome but not a useful one. The method below
removes them before the run.


Why this works, and what the platform checks after a run: [HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md).

## The method

1. **Know each source.** For every service the report reads, write down: the tool and its exact arguments; what it returns; its
   limits (rate, daily budget, how far back its data goes); what it cannot answer; and any field that is misleading when read
   literally. Those last ones become the brief's **domain notes**.
2. **Let code do every count.** If a source offers a tool that runs code against its own data (for example the Cloudflare
   service's `execute` tool), put one block of code in the brief that returns every number the report needs: totals, counts per
   group, clusters, status checks. Agents then quote the numbers; they never count. Run the code yourself once through the hub
   before you write the brief, to see exactly what the agents will receive and to catch a result that is too big.
   - Return what happened, not only what is configured. "25 requests blocked this week by the managed rules" cannot be misread;
     a setting called `waf: off` can.
   - Leave sensitive values out in the code itself (verification tokens, keys). An agent cannot quote what it never received.
   - A code-running tool lets an agent run code of its own too. Give the service a read-only credential and read
     [CODE-RUNNING-SERVICES.md](CODE-RUNNING-SERVICES.md) first.
   - Keep the result small: group by stable keys, and cap long lists with a count of the rest.
   - **If a source cannot run code,** ask the hub to count instead: add an `aggregate` spec to that call (see
     [PROJECTS-AND-SERVICES.md § Counting in the hub](PROJECTS-AND-SERVICES.md)). This works only for services an admin has opted
     in (`configuration.aggregate: true`); at paichart.app that is GreyNoise, InternetDB and AbuseIPDB (on a self-hosted install
     the hub switch must be on too). Aggregate every number the report states from that source, or make a second, narrow call for
     the one value you need. Group by exactly what the sentence will say: grouped by two fields, an agent adds rows together to
     answer a one-field question. Where aggregation is not available, the brief must forbid counts, shares and rankings over that
     source's results and have agents name the items instead.
   - Go through every section of the report you are asking for and list the counts it needs or invites — "the other N items",
     "the remaining N events", "N of last week's items came back". Each one must be a field the code returns. If it is not, add it
     to the code or change the section so it names the items instead. In practice, the one count the code leaves out is the one
     that comes back wrong.
   - If no source can run code, the counting stays with the agents for now. Keep the numbers few, and expect the reviewer to
     refuse more often.
   - Three more places agents form numbers of their own, each seen in an audited run:
     - **The summary.** An email or summary section restates facts already given, with the same values; it adds no new count,
       pattern, ranking or comparison. Say so in the brief.
     - **Repeats over time.** Never let agents describe a rhythm ("daily", "weekly") from the dates; return it from the code (for
       example the days between hits, or "every N days" when the gap is constant) or have them list the dates.
     - **Decision tables.** If the brief gives rules for a suggested action, end the table with a catch-all row ("no rule matched:
       investigate") and say which rule wins when two match ("first match wins, in this order"). Otherwise agents decide alone.
       Put the table in its own `DISPOSITION RULES (applies to every role): …` paragraph, so the Writer and the Reviewer both
       receive its thresholds word for word (see the skeleton).
3. **Have someone else read your domain notes before the first run.** The notes are the one part of the brief nothing checks: the
   rules below compare the report with its sources, not with the truth, so a wrong note goes straight into the report.
4. **Write the brief from the skeleton below.** Its rules exist for one reason each: the numbers rule stops counting, the source
   block stops data being lost between agents, the coverage table stops coverage being miscounted, and the evidence appendix gives
   the reviewer something to check every number against.
5. **Check before you spend.** The code in the brief is the code you ran; the brief has no ids left from an earlier project; you
   know roughly what the run costs.
6. **Run each attempt in a new project.** A second run of the same objective in the same phase is stopped by the platform's
   duplicate guard, and anywhere in the same project its agents can pick up the first run's results. Keep earlier attempts, renamed,
   as a record. Save each run's source data somewhere of your own as well: the platform does not keep it for ever.
   Mind shared budgets: if an earlier run spent most of a source's daily limit, run the next one the following day.
7. **If the reviewer refuses, first ask whether the fault is in your brief.** A wrong domain note reaches the report as fact and
   passes every rule in this guide; if the reviewer's blocking item names something the brief told the agents, correct the brief and run
   again. Otherwise, **find where the problem started.** Read each agent's output in turn (`agent.results` on each task of
   the run) and check which of the source block's fields it still carries and which numbers it states that the block does not
   support. Fix the brief at that step. Do not ask the reviewer to look at more data: if an earlier agent made the mistake, more
   of its output only repeats the mistake.
8. **Judge it over several runs, not one or two.** A report pipeline is ready when, over about ten runs, no approved report contains a
   number the evidence does not support and the reviewer has refused every report that did. A first draft is approved only some of the
   time; two approvals in a row can be luck. If you show a refused report, correct it against the raw results yourself and say that you
   did.

## Skeleton brief

Replace everything in angle brackets. Keep the capitalised rule names: the agents and the reviewer refer to them.

**Rules every agent must follow go in labelled paragraphs.** A paragraph that starts with a capitalised label followed by a bracket
naming every role — `NUMBERS RULE (applies to every role): …` — is copied by the platform word for word into each agent's prompt.
Everything else in the brief (the steps, the code, the deliverable) reaches each agent only as the coordinating agent rewrites it.
So: put each rule that every agent must follow in its own labelled paragraph; keep it one paragraph (bullet lines straight after it
belong to it); keep all of them together under 12,000 characters; and do not put a label inside a code block or in bold, where it is
not copied. A rule written anywhere else may arrive shortened or not at all.

````text
<One sentence: what the report is, over what period, and what a person will decide from it.>

NUMBERS RULE (applies to every role): every number in the report must be a value returned by the call in step 1 (or by an
enrichment service in step 2), quoted, never recomputed or counted by hand. If a number you want is not in the returned JSON,
write "not computed" rather than working it out. Summary sentences restate returned totals; they never add rows up. No
subtraction, sum or ranking ("the other N", "the highest"): those are returned fields, or the items are named. Quote timestamps; never
describe the gap between them.

PLAIN WORDS (applies to every role; the reviewer treats any breach as a blocking error): describe things only by their returned
fields and values. No proportion or size words (majority, most, few) — quote the numbers. No intent or behaviour words of your own
(probing, scanning, targeting, campaign) — quote what the source returned, and a service's own words only as its returned text. No
rhythm words (regular, recurring, burst) — quote the dates. No comparison adjectives (unusual, notable, highest) unless a returned
field states that comparison. Interpretation belongs only in the suggested actions, which cite their rule and the values they rest on.

1. <DATA> — ONE call: services(action:'call', targetService:'<service>', tool:'<code tool>', arguments:{ code: <the code block
below, sent exactly as written> }). Do not edit, shorten or reformat the code. It returns: <every field, one line each>.
EVERY role passes the whole returned object on to the next role unchanged, never a summary of it. If the call fails, say so
plainly and stop; do not rebuild the numbers another way.

HANDOFF FORMAT (mandatory, every role): each role's output ENDS with a section headed exactly "SOURCE BLOCK (verbatim)". It holds
(1) the step-1 object exactly as returned, in one json code block, and (2) each enrichment service's result exactly as returned,
one json code block per service, with the budget readings. Copy it from the previous role's SOURCE BLOCK character for
character: never rebuild, reorder, trim or summarise it, and never drop a field. Findings, tables and prose come before it. The
Writer's "Source totals (as returned)" section IS this block.

```js
<the code you ran in step 2 of the method>
```

2. ENRICHMENT — call each service's budget tool first. Then one batch call per service: <service, tool, which list from step 1>.
If a budget is short, check one item per group and mark the rest "not checked: budget — same group as X". Never retry an item
that came back unchecked. Quote every value as returned.

ENRICHMENT COVERAGE (mandatory): after the enrichment calls, write a COVERAGE TABLE built only from the enrichment results: one
row per item, one column per service, each cell exactly "checked" or "not checked: <reason>". It goes into the SOURCE BLOCK.
Every statement about which items a source checked names the items or points to the table. Never write "all", "every" or a
number of items checked.

DOMAIN NOTES (applies to every role; read before interpreting):
- <each misleading field and how to read it>
- <what each status or source value means; "say its meaning was not looked up" for anything else>
- <what the data cannot show, so no one claims it>

DISPOSITION RULES (applies to every role; the first rule that matches wins, in the order listed): a SUGGESTED action per item,
labelled as a suggestion for a person to decide; state the rule id and quote the values it rests on.
  - R1 — <condition on returned values> → <action>
  - R2 — <condition> → <action>
  - R9 — none of the above → investigate; write "no rule matched".

DELIVERABLE (markdown):
- Summary: restating returned totals only.
- <one finding per item: the source's facts quoted, then each enrichment source on its own labelled line>
- <correlations, stated as facts from the returned groups>
- SUGGESTED actions per item, following the DISPOSITION RULES paragraph above: the rule id and the quoted values it rests on.
- A 3–5 line summary ready for email, restating facts given above only.
- LAST SECTION, "Source totals (as returned)": the SOURCE BLOCK. The reviewer checks every number and every claim against it.
Never invent items or values; say plainly what could not be read. <Read-only statement: any change is a person's action after
approval.>
````

## A worked example

A triage of every request a Cloudflare zone blocked in the last seven days, built on this skeleton, looks like this in outline:

| Part | What it holds |
|---|---|
| Step 1 code | reads the zone's raw firewall events for 7 days and its custom rules; returns totals, counts by action, by block source, by network and by rule, clusters (network + block source + rule), the 15 busiest paths with a count of the rest, and one row per IP; plus, for IPs a person approved for blocking last time, whether each came back and which rule blocked it |
| Enrichment | three free threat-intelligence services, one batch call each, budget first |
| Domain notes | what each block source means; that every event in the window was blocked, so nothing "reached the site" |
| Deliverable | summary, prior containment, clusters, one finding per IP, suggested dispositions, a containment list for approval, an email summary, the evidence appendix |
