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
     - **Decision tables.** If the brief gives rules for a suggested action per IP address, write the table as data: a
       `DISPOSITION SPEC (…)` label followed by a JSON block (see the skeleton and "Sections the platform writes" below). The platform
       then works out each IP's first matching rule from the services' recorded results and writes the dispositions, the containment
       candidates and the email summary itself; no agent applies the table or counts its own selections. End the table with a default
       rule, and list the rules in the order they should win.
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

## Claim inventory (fill it in before the first run)

Every report refused so far for a number had the same cause: the report asked for a claim that no returned field answered, so an
agent worked it out, and the reviewer caught it. Most of these are predictable from the brief alone. Before the first run, go through
the DELIVERABLE section by section, write down every claim of these kinds that it asks for or invites, and give each one an answer
from the right-hand column. A claim with no answer is a refusal waiting to happen: fix the brief, not the run.

| Claim the report makes | Seen failing live as | Acceptable answers |
|---|---|---|
| A total, or a count per group | a role adding rows together | a field the code returns, or a hub `aggregate` row |
| "The other N", "the remaining N" | "the other 3 observed IPs" counted by hand | a returned field for exactly that remainder |
| A share, "N of M" | "5 of the 10 enriched IPs were sent" | N and M from the same returned object, each named |
| Which items a service checked, sent or skipped (coverage) | "four … plus one … were not sent" | a platform-written coverage line or table to quote, or the items named |
| Most, fewest, ties, a ranking | "the highest", "tied" judged from a list | a returned rank or extremes field, quoted whole |
| Timing, repeats, a rhythm | "daily", "every other day" from dates | returned days, gaps, an "every N days" field, or the dates listed |
| Similarity (same range, same paths) | "adjacent", "same range" | a returned grouping field (shared prefixes, path-set groups) |
| A comparison across two sources | "the IP with the most open ports and reports" | none: forbid it, and have agents quote each item's own value |
| A cut list ("top 10", "the rest") | a cut list described as complete | the list's "not shown" count, quoted beside it |
| A suggested action per item | an agent applying the decision table | a `DISPOSITION SPEC`, so the platform decides and writes it |
| A summary of the above | a new count appearing only in the summary | nothing new: the summary restates claims already given, same values |

Two rules go with the table. Put each answer where agents will see it: a field in the returned data, or a rule in a labelled
paragraph that applies to every role (a rule written in a step reaches only the agent the coordinator copies it to, and sometimes
none). And when the same kind of claim is refused twice, do not reword the rule a third time: add the field at the source.

## Skeleton brief

Replace everything in angle brackets. Keep the capitalised rule names: the agents and the reviewer refer to them.

**Rules every agent must follow go in labelled paragraphs.** A paragraph that starts with a capitalised label followed by a bracket
naming every role — `NUMBERS RULE (applies to every role): …` — is copied by the platform word for word into each agent's prompt.
Everything else in the brief (the steps, the code, the deliverable) reaches each agent only as the coordinating agent rewrites it.
So: put each rule that every agent must follow in its own labelled paragraph; keep it one paragraph (bullet lines straight after it
belong to it); keep all of them together under 14,000 characters; and do not put a label inside a code block or in bold, where it is
not copied. A rule written anywhere else may arrive shortened or not at all.

**Let the platform write the source data (recommended since December 2026).** Put the line `SOURCE DATA: platform-written` in the
brief, once, on a line of its own. The platform then keeps every service result the run receives, shows each later agent the same
copy, and writes the report's last section, "Source totals (as returned)", itself; no agent copies it. With that line, write the
HANDOFF FORMAT paragraph the opposite way to the skeleton below: no role writes, copies or points to a service result in its own
output. The live threat triage brief does this (version 4.16). Without the line, the skeleton's copy duties apply. How it is checked,
and what it cannot promise: [How source data is checked](HOW-SOURCE-DATA-IS-CHECKED.md).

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

PLATFORM-WRITTEN SECTIONS (applies to every role): the platform works out each IP's suggested disposition — the first matching rule
of the DISPOSITION SPEC in this pipeline's brief (read only by the platform; its rules are printed in the platform's own section), from
the services' recorded results — and writes three sections of the report itself: "Suggested disposition per IP", "Containment
candidates" and "Email-ready summary". No role works out, lists or counts dispositions, and the Writer does not write those three
sections. Where another section mentions an IP's suggestion, it names the rule id only. A Reviewer does not expect those sections in
the draft.

DISPOSITION SPEC (the platform computes each IP's rule from this; first match wins, in the order listed):
```json
{"version":1,
 "subjects":{"service":"<service that returns the IP list>","tool":"<tool>","from":"<path to the list>"},
 "sources":{"svc":{"service":"<enrichment service>","tool":"<tool>","from":"results","key":"ip"}},
 "rules":[
  {"id":"R1","suggest":"contain","when":{"all":[{"field":"svc.<field>","op":"eq","value":"<value>"}]}},
  {"id":"R9","suggest":"investigate","default":true}],
 "containRules":["R1"]}
```

DELIVERABLE (markdown):
- Summary: restating returned totals only.
- <one finding per item: the source's facts quoted, then each enrichment source on its own labelled line>
- <correlations, stated as facts from the returned groups>
- Not written by the Writer: "Suggested disposition per IP", "Containment candidates" and "Email-ready summary" — the platform writes
  and places them (PLATFORM-WRITTEN SECTIONS).
- LAST SECTION, "Source totals (as returned)": the SOURCE BLOCK. The reviewer checks every number and every claim against it.
Never invent items or values; say plainly what could not be read. <Read-only statement: any change is a person's action after
approval.>
````

## Sections the platform writes

When a brief carries a `DISPOSITION SPEC`, the platform — not an agent — writes three sections of the report: each IP's first matching
rule with the values it rests on and your rule table printed in full, the containment candidates (the rules you list in `containRules`;
`blockedRules` lists IPs already blocked this period), and the email summary. Each line says who wrote what: the match is the platform's,
the suggestion word is your table's, and the decision is the reader's.

- **What the spec can say.** Rules compare one returned field with a fixed value (`eq`, `ne`, `in`, `notIn`, `gte`, `lte`, `gt`, `lt`,
  `contains`, `exists`, `missing`) or test whether a service answered for the IP (`coverage`: `checked`, `not-checked`, `not-returned`,
  `errored`), combined with `all`/`any`. The last rule must be the default. At most 20 rules, 4 KB; services must be the platform's own
  active services. A spec the platform cannot use stops the run before any model call, saying which part is wrong.
- **When it cannot compute.** If a service's answer is missing, cut off or an error, the platform does not guess: the IP, or the whole
  table, reads "not computed" with the reason. A service answer is stored up to 50 KB, so a week with **more than about 15 IP
  addresses** (with the triage brief's Cloudflare query) reads "not computed" — the report says so instead of giving dispositions.
- **Who checks the platform's sections.** The platform's code does, and its tests; the report reviewer checks the rest of the report and is
  only a weak second check on these sections (it accepts most platform-written lines as given). A wrong disposition here means a fault in
  the platform or in your spec, so check the spec's rules against a few IPs you know when you first write it.
- **What the Writer must not do.** Any section the Writer writes under one of these three headings is removed from the report. If the
  platform could not fully check a draft, it withholds any line that looks like one of these headings (including a prose line that starts
  with one of the phrases) and says so at the top of the report.

## A worked example

A triage of every request a Cloudflare zone blocked in the last seven days, built on this skeleton, looks like this in outline
(the whole brief, as a reference example: [`edge-threat-triage`](https://github.com/paichart/paichart-configs/tree/main/usecases/edge-threat-triage)):

| Part | What it holds |
|---|---|
| Step 1 code | reads the zone's raw firewall events for 7 days and its custom rules; returns totals, counts by action, by block source, by network and by rule, clusters (network + block source + rule), the 15 busiest paths with a count of the rest, and one row per IP; plus, for IPs a person approved for blocking last time, whether each came back and which rule blocked it |
| Enrichment | three free threat-intelligence services, one batch call each, budget first |
| Domain notes | what each block source means; that every event in the window was blocked, so nothing "reached the site" |
| Deliverable | summary, prior containment, clusters, one finding per IP, suggested dispositions, a containment list for approval, an email summary, the evidence appendix |
