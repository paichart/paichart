# A security report pipeline — walkthrough (weekly edge threat triage)

**Worked example:** task `cmxwnnm0d01cpyxc347best28` "Edge threat triage: who hit paichart.com over the last 7 days (protocol:
artifact-synthesis)", POV "Edge Threat Detection and Response", phase **Edge Triage**, stage **Weekly edge triage**. Launched
2026-12-21 02:30:40Z, released 02:48:44Z (18 minutes). Brief: triage **v4.18** (43,150 characters). Every agent ran on Sonnet 5.

**The report in one sentence:** one written brief becomes four agents in a row — fetch, extract, write, review — that turn a week of blocked
traffic at the Cloudflare edge and three threat-intelligence lookups into a checked report with containment suggestions for a person;
the platform computes the suggestions and writes the coverage itself, and releases the report only over a fresh reviewer approval.

**Addresses are masked.** The report names real third-party addresses. Here the ten enriched ones are **IP 1 … IP 10**, in the
order the report lists them; the rest are counted, not named. The brief itself, with documentation addresses in place of the real ones, is
public: [`paichart-configs/usecases/edge-threat-triage`](https://github.com/paichart/paichart-configs/tree/main/usecases/edge-threat-triage).

**Run on the hosted demo.** The four services this brief calls (`cloudflare-service`, `greynoise-service`, `abuseipdb-service`,
`internetdb-service`) are not part of the self-host install; the use case README says what running it yourself takes.

**Companions:** [writing a report brief](../WRITING-A-REPORT-BRIEF.md) (the method) · [how reports stay accurate](../HOW-REPORTS-STAY-ACCURATE.md)
(the checks) · [report pipeline or chat?](../REPORT-PIPELINE-OR-CHAT.md) · [running one](../PROJECTS-AND-SERVICES.md).

## The map (what talks to what)

```
brief (the task description)
   │ read by
Report task (root) ── run 1: CREATE ──► the Pipeline Harness plans the run, creates four child tasks and stops
   ▼
 Acquirer ──► Harvester ──► Editorial Writer ──► Publication Reviewer        (strict order: each waits for the one before)
   │ every call through the MCP hub
   ▼
 Cloudflare edge (1 call) · GreyNoise (budget + 1) · AbuseIPDB (1) · InternetDB (1) · five hub counts
   │
Report task ── run 2: SYNTHESIZE ──► the platform writes the decision sections + the report gate decides ──► released report.md
                                                                                                    │
                                                                                       a person decides what to contain
```

There are **no gates inside a report pipeline**: the report changes nothing, so nothing waits for a person until the report is read.
The person's decision comes after, and a change goes through a program with its own gates (Stop 8).

## Stop 1 — The brief (the task's description)

**Where:** POV → phase *Edge Triage* → stage *Weekly edge triage* → the task. Its description *is* the brief. The title's
`(protocol: artifact-synthesis)` selects the report playbook.

**What it holds, top to bottom:**

| Part | What it does |
|---|---|
| Objective (first paragraph) | the question: who did the edge block in the last 7 days, and what should a person consider containing |
| `SOURCE DATA: platform-written` | one line that switches on the platform keeping every service answer and showing it to each later agent; no agent copies data forward |
| NUMBERS RULE · PLAIN WORDS · SUMMARY RULE | every number is a returned value, quoted with its field name; no counting by hand; no adjectives the data does not state |
| Step 1 + its code | **one** call that runs code at Cloudflare and returns every total, group and ranking already computed |
| Step 2 | the three enrichment services, one batch call each, on the 10 enriched addresses only |
| Step 3 | five counts the **hub** computes over the enrichment answers (`A-GN-OBSERVED` … `A-ABUSE-SCORE`) |
| Domain notes | what each field means, stated once, so the agents and the reviewer read them the same way |
| `DISPOSITION SPEC` | the team's rule table (R1 contain … R7 investigate), as JSON the **platform** applies — no agent decides a suggestion |
| Deliverable | the report's sections, and which four the platform writes |

**Key takeaway:** *"The team writes the question, the sources and its own rules once. The agents fetch and write; they never decide."*

## Stop 2 — The report task (the root)

**It runs twice:**

| Run | When | What it did |
|---|---|---|
| **CREATE** | 02:30:40 (214 s) | read the brief; created the child stage *"Pipeline: Edge Threat Triage (Run 20261221-0231)"* and four tasks in a strict chain, each with its own brief; stopped |
| **SYNTHESIZE** | 02:47:22 (83 s) | after all four finished: read their results, the platform wrote its sections (Stop 7) and the report gate decided (Stop 7); published `report.md` |

The root's comments carry each run's summary and the artifact links. **Re-running** the same question in the same project needs a new
task and the earlier run acknowledged (here the title says *"over"* where the first run said *"in"*, and the earlier pipeline stage is
listed in `duplicateAcknowledged`) — [Troubleshooting a run](../TROUBLESHOOTING-A-RUN.md), *Launching again in the same project*.

**Key takeaway:** *"One task coordinates the run, and the platform — not an agent — has the last word on release."*

## Stop 3 — The Acquirer (fetch the data)

**Where:** child stage → *"Phase 0: Acquire Cloudflare edge events + enrichment…"*. 02:34:02 → 02:36:51 (169 s).

**What it did: ten calls, all through the hub, nothing else.** The report's last section lists them as **S1–S10**:

| Call | Service · tool | Answer |
|---|---|---|
| S1 | cloudflare-service · execute (step-1 code) | one compact JSON line: 127 events, 27 addresses (26 IPv4, 1 IPv6), 4 rules, 70 paths, 14 networks, 7 countries; all 127 events were blocks |
| S2 | greynoise-service · budget | `used 10, remaining 0` — the day's free lookups were spent by an earlier run |
| S3 | greynoise-service · check_ips | 6 of the 10 addresses, all answered **from the service's cache** (no lookups spent) |
| S4 | abuseipdb-service · bulk_check | all 10 |
| S5 | internetdb-service · lookup_ips | all 10 |
| S6–S10 | the five hub counts (`aggregate`) | counts over S3–S5, computed by the hub's code |

**Why S3 sent only 6:** the brief says that when GreyNoise's budget is short, check **one address per cluster**. The Acquirer did
exactly that, and the report says so — it does not guess for the other four (Stop 7).

**Why step 1 is code, not a list of events:** a model summarising 127 events can miscount; code at the source cannot. The code also caps
every list so its answer stays under the Cloudflare service's size limit (about 24,000 characters; this answer was 20,332), and says
how many rows of each list are not shown.

**Key takeaway:** *"The data comes from your sources, through one hub, and every number in it is computed by code."*

## Stop 4 — The Harvester (extract the findings)

**Where:** *"Phase 1-2: Harvest triage findings…"*. 02:36:52 → 02:40:04 (192 s).

It reads the source data the platform shows it — it makes **no** calls of its own — and lays out the findings: the prior-containment
check (six addresses a person approved for containment earlier; which came back this week), the clusters (network · block source · rule),
one finding per enriched address, the 17 addresses not enriched, and the correlations the step-1 code returned (ties, shared prefixes,
identical path sets). Every value carries its field name, so the Writer quotes rather than retypes.

**Key takeaway:** *"Findings are organised, not invented: each one points back to the field it came from."*

## Stop 5 — The Editorial Writer (write the report)

**Where:** *"Phase 3,5-6: Draft the incident triage report"*. 02:40:08 → 02:43:50 (222 s).

It writes the sections the brief asks for — Summary, Prior containment, Clusters, Per-IP findings, IPs not enriched, Correlations — and
**not** the four the platform writes (Stop 7). A Per-IP finding looks like this (IP 1, abridged):

```
IP 1 (eventsRank 1) — events 73, country NL, … sources [firewallManaged] …
- GreyNoise: checked true, observed false, … classification null, fromCache true. Coverage: returned.
- AbuseIPDB: abuseConfidenceScore 100, totalReports 2112, … Coverage: returned.
- InternetDB: recorded false, ports [], vulns []. Coverage: returned.
```

Each source on its own line, quoted as returned, with its coverage cell. Where a source did not answer, the line says which cell and why
(for IP 4: *"not sent"*, with GreyNoise's budget reading quoted) — never a reason the Writer made up.

**Key takeaway:** *"The writer quotes; it does not count, rank or characterise beyond what the data says."*

## Stop 6 — The Publication Reviewer (check it)

**Where:** *"Phase 4,7: Review the triage draft"*. 02:43:52 → 02:47:21 (209 s).

It checks every number, correlation and characterising word in the draft against the same source data, and ends with a verdict.
**This run: APPROVED, score 92, no blocking issues.** The reviewer's own output is forensic only — it never becomes the report.

**Key takeaway:** *"A second agent checks the first against the sources before anything is released."*

## Stop 7 — What the platform writes, and the report gate

At SYNTHESIZE the **platform** — code, not an agent — adds four sections to the Writer's draft:

1. **Suggested disposition per IP.** It applies the brief's `DISPOSITION SPEC` to the recorded answers — first matching rule wins — and
   prints the table and each address's matching rule with the values it rests on:
   - **R1 (contain): IP 2, IP 6** — GreyNoise classification "malicious" and AbuseIPDB score 100;
   - **R2 (investigate): IP 1, IP 3, IP 4, IP 5, IP 7, IP 8, IP 10** — AbuseIPDB score 100, GreyNoise not observed or no result;
   - **R7 (investigate): IP 9** — no other rule matched.
2. **Containment candidates** — the R1 addresses, IP 2 and IP 6, *"for the person who receives this report to decide; this report
   blocks nothing"*.
3. **Email-ready summary** — the same counts, ready to paste.
4. **Source totals (as returned)** — every answer S1–S10 verbatim, and the **coverage table** with one line per service:

   ```
   S3 greynoise-service coverage: sent 6 of enrichIpList 10; returned 6: …; not returned 0; not sent 4: IP 4, IP 5, IP 7, IP 8
   S4 abuseipdb-service coverage: sent 10 of enrichIpList 10; returned 10: …
   S5 internetdb-service coverage: sent 10 of enrichIpList 10; returned 10: …
   ```

**The report gate.** An "approved" stands only over a fresh, parsed APPROVED verdict from this run's reviewer, on the very draft that
reviewer judged; otherwise the report is marked **not released**. The platform also compares the values the report quotes with what
the services returned, and counts any that differ (`quoteMismatches`). This run, on the root task (`metadata.qualityGate`):

```
outcome approved · reviewerScore 92 · reportGate v2: forced false, freshness same, quoteMismatches 0
```

**Key takeaway:** *"The suggestions are the team's own rules applied by code, and the report is released only if the check passed."*

## Stop 8 — What happens next (a person, then a program)

The report is the end of the pipeline; it changes nothing. In this project a person read the containment candidates, approved them, and
wrote a short change request. A **program** then built the change in phase *Edge Contain*: a network leg (Harvester, Author, Reviewer)
wrote an access list denying the two addresses at the edge switch, the leg's reviewer approved it (90), the final review across the
package approved it (91), and a person released it at the change gate. That program is the public use case
[`contain-ips-edge`](https://github.com/paichart/paichart-configs/tree/main/usecases/contain-ips-edge) (with documentation addresses
standing in for IP 2 and IP 6); the [program walkthrough](PROGRAM-WALKTHROUGH.md) and the
[network leg walkthrough](NETWORK-LEG-WALKTHROUGH.md) cover how a program works.

Today the person writes that change request; passing the approved list straight into the program is not built yet.

**Key takeaway:** *"The report suggests, a person decides, and a program builds the reviewed change — each step on record."*

## The run in numbers

| Role | Start → end (UTC) | Time |
|---|---|---|
| Report task, CREATE | 02:30:40 → 02:34:15 | 214 s |
| Acquirer | 02:34:02 → 02:36:51 | 169 s |
| Harvester | 02:36:52 → 02:40:04 | 192 s |
| Editorial Writer | 02:40:08 → 02:43:50 | 222 s |
| Publication Reviewer | 02:43:52 → 02:47:21 | 209 s |
| Report task, SYNTHESIZE | 02:47:22 → 02:48:44 | 83 s |
| **Whole run** | **02:30:40 → 02:48:44** | **about 18 minutes** |

The released `report.md` is about 70,000 characters, most of it the verbatim source data at the end.

## What to check yourself (two minutes)

- [ ] The root task's `qualityGate`: outcome approved, `reportGate.forced` false, `quoteMismatches` 0.
- [ ] In the report, every containment candidate's values appear in its *Per-IP findings* entry and in S3–S5 under *Source totals*.
- [ ] The coverage lines' counts match the coverage table (S3: 6 returned, 4 not sent).
- [ ] The *Prior containment* section says which earlier-approved addresses came back this week.
