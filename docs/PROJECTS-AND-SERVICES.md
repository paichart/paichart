# Projects, approval gates, reports and hub services

This page covers the work you do around programs: building a project plan by hand, adding an approval gate with a step
that runs when someone releases it, producing a report with a pipeline, calling the services registered on your hub, and
using the built-in prompts. Every step goes through the hub's MCP tools (`project`, `perform`, `template`, `services`,
`registry`, `list_prompts`, `prompt_command`). A program run is covered in [OPERATING.md](OPERATING.md), and a single
pipeline in [PIPELINES.md](PIPELINES.md).

The tool descriptions list every action and field. This page gives the recipes and the refusals you will meet.

## 1. Build a project plan

A project (called a POV in the tools) contains phases, a phase contains stages, and a stage contains tasks.

1. **Create the project, with its phases:**

   ```
   perform(action: "pov.create", parameters: {
     title: "…", description: "…", objective: "…", customerName: "…",
     countryCode: "DE",                       // required: countryCode, countryName or countryId
     priority: "HIGH",                        // URGENT | HIGH | MEDIUM | LOW
     phases: [ { name: "…", type: "EXECUTION", description: "…" }, … ] })
   ```

   - Without `phases`, three default phases are created (Planning / Build / Assessment). Supplying `phases` replaces them.
     Names must be unique within the project, and you can supply up to 20.
   - **A phase description has room for a full playbook,** and the reader of a task sees it. Use it to say what the phase is for,
     which services and tools it uses, the access it needs, and its rules (read-only, what never to touch). That way each task
     description can stay short.

2. **Create the stages:**

   ```
   perform(action: "stage.create", parameters: { povId, phaseId, name: "1.1 …" })
   ```

   - Pass **`phaseId`** (from the `pov.create` result, or `project(action: 'pov.details')`) rather than `phaseName`. A phase
     name is looked up only if it contains letters, digits, spaces and `- _ .`; a name with `&`, `/`, `(` or a comma is
     refused with "Name contains invalid characters".

3. **Create the tasks:**

   ```
   perform(action: "task.create", parameters: { povId, stageId, type, priority, title, description, dependencyIds? })
   ```

   - Pass **`stageId`**. If the phase has no stages yet, the task is refused; it is never moved to another phase.
   - **`type`** is one of `ACTION | DECISION | MILESTONE | APPROVAL | DOCUMENT | MCP_SERVICE | PIPELINE`. There is no `REVIEW`
     type: use `DOCUMENT` for a write-up or review.
   - **`priority`** on a task is `HIGH | MEDIUM | LOW`. `URGENT` is for projects only.
   - **`dependencyIds`** makes the task wait for others. A dependency must exist before you can name it, so create tasks in order.
   - `task.create` never attaches an agent. Attach one afterwards (see section 2).

4. **Writing a good task description** that an agent or a person can carry out:
   - name the **service and tool** to use;
   - say **what to report** (the table, the counts);
   - say **what it is evidence for** (a control, a question);
   - state **the rules**: read-only, quote returned values exactly, never invent a value, and label a disposition as a
     *suggestion* for a person.
   - Use placeholders such as `<account-id>` for values the person has not given you. Never make one up.

5. **Moving a task by hand:**
   - `OPEN` cannot go straight to `COMPLETED`. Move it to `IN_PROGRESS` first with `task.update`, then call `task.complete`
     (optional `summary` of up to 500 characters, and `confidence`).
   - A comment (`task.comment`) holds **at most 2,000 characters**. Split a long report across several comments, and say
     "part 1 of 3" in each.

## 2. Attaching an agent: when does it run?

Find templates with `template(action: 'list')`. What exists depends on your install.

| Call | What happens |
|---|---|
| `agent.configure` | Attaches the template. **Nothing runs** until `agent.execute`. Use it for a plan you will run later. |
| `agent.assign` | Attaches the template, and **starts it now** if the task is `OPEN`, not `PIPELINE`, and has no unfinished dependencies. If it has unfinished dependencies, **it starts by itself when they complete.** |
| `agent.execute` | Runs, or re-runs, the task. Pass `waitForCompletion: false` to get the execution id back at once, then use `agent.status` and `agent.results`. |

**Before starting anything that runs an agent, tell the person.** It spends their model credit.

## 3. An approval gate with a step that runs on release

Use this pattern when a person must decide before something is sent or done, and the follow-up should happen without
anyone remembering to start it:

```
Review     (DOCUMENT)  a person or agent checks the result and writes what is to be approved
   ↓ dependencyIds
Approval   (APPROVAL)  the person's decision; its description says exactly what APPROVE means
   ↓ dependencyIds
Follow-up  (ACTION)    agent attached with agent.assign; it starts when the approval is completed
```

- **Completing an APPROVAL task** is refused while its dependencies are unfinished (`DEPENDENCY_NOT_SATISFIED`).
- **An agent never runs on the APPROVAL task itself.** `agent.assign`, `agent.configure` and `agent.execute` refuse it
  (`APPROVAL_TASK_NOT_EXECUTABLE`); a person completes it. Put any agent help on a task before it, as in the Review step above.
- **The follow-up task attached with `agent.assign`** stays waiting, then starts when the approval completes. This is how
  "release the gate and the summary email goes out" works. Put the exact text to send, or exactly where to find it, in the
  follow-up's description, and tell it to send that text word for word.
- **Sending email or a message** needs a notification service registered on your hub. Look for one with
  `services(action: 'discover', capability: 'notification')`. Then make one `services(action: 'call', …)` with the tool and
  arguments its listing shows (`registry(action: 'tools', service_name: …)`).
- **Never complete an approval task the person has not approved.**

## 4. A report pipeline

To have a report pipeline gather facts from your services and write a reviewed report, create a `PIPELINE` task whose title ends
with `(protocol: artifact-synthesis)` — the report pipeline's protocol name, which the platform reads from the title — then run it:

```
perform(action: "task.create", parameters: { povId, stageId, type: "PIPELINE", priority: "HIGH",
  title: "Weekly edge threat digest (protocol: artifact-synthesis)", description: "<the brief>" })
perform(action: "agent.execute", taskId: "<task id>", waitForCompletion: false)   // attaches the Pipeline Harness
```

- **The pipeline runs four roles in turn:** one gathers events from the services named in the brief, one extracts the facts,
  one writes the report, and one reviews the report against the facts.
- **The brief is the task description.** For a report that reads live data, write it with
  [WRITING-A-REPORT-BRIEF.md](WRITING-A-REPORT-BRIEF.md): code does every count, every role passes the source data on verbatim,
  and the reviewer checks the report against it. Name each source as `service + tool + exact arguments`, and the period to cover.
  Give the budget rules (see section 5) and the shape of the report: headline numbers, one finding per item, suggested
  dispositions labelled as suggestions, and a short summary ready for email.
- **The reviewer can refuse the report.** A `NEEDS-REVISION` verdict means the report is **not released**. Read the reviewer's
  reasons with `agent.results`. They are usually specific (a miscounted cluster, a claim with no source).
  - A person can correct the report against the raw service results and post the corrected version as comments on a review
    task (section 3). Say in the first comment that it was edited after review, and why.
  - Or re-run in a **new project**: a completed pipeline is not re-run in place, and a second run of the same objective in the
    same project is stopped by the duplicate guard ([PIPELINES.md](PIPELINES.md)). Keep the earlier attempt as a record.
- **For a weekly or recurring report,** state the period as "since <timestamp of the last approved report>" rather than "the
  last 7 days", so weeks do not overlap. Name the previous report's task so the run can compare against it.

## 5. Calling hub services

- **Find what you can call:**
  - `services(action: 'discover')` (optionally with `capability`) lists services;
  - `registry(action: 'tools', service_name: '…')` lists a service's tools and their parameters;
  - `services(action: 'health', service_name: '…')` checks a service is up.
- **Call a tool:**

  ```
  services(action: 'call', targetService: '<name or id>', tool: '<tool>', arguments: { … })
  ```

  Only tools registered for that service can be called. Any other tool is refused with `UNAPPROVED_TOOL`.
- **The call gate refuses some arguments,** for safety. Know these before writing a brief or code that a service runs:
  - `${…}` anywhere, including JavaScript template literals. Build strings with `+` instead.
  - An uppercase `$NAME` (looks like a shell variable).
  - Admin-panel and dotfile probe paths (`/wp-admin`, `/phpmyadmin`, `/.env`, `/.git`, …).
  - Cloud metadata addresses.

  When you report what a scanner asked for, take the path from the returned events. Never type it into an argument.
- **Spend lookups carefully.** Many free intelligence services have small daily or hourly budgets.
  - If a service offers a budget or quota tool, call it first.
  - Batch lookups into one call where the tool accepts a list.
  - Enrich only new items, and never retry an item that came back unchecked.
  - When a budget is short, look up one representative of a cluster (same network, same request, same rule) and mark the
    rest "not checked: budget — same cluster as X".
- **Quote what a service returns, and say plainly what could not be read.** A missing answer is a fact to report, not a gap
  to fill.

### Counting in the hub (`aggregate`) — on at paichart.app; off by default on your own install

For a service that cannot run code against its own data, the hub can do the counting: add an `aggregate` spec to the call and
the hub returns only the counts it computed from the service's complete answer — never the raw records alongside.

```
services(action: 'call', targetService: 'internetdb-service', tool: 'lookup_ips', arguments: { ips: [ … ] },
         aggregate: { from: 'results', groupBy: ['recorded'], metrics: { ips: 'countDistinct:ip' } })
```

- **Spec:** `from` (path to the array, `[*]` flattens), optional `where` (`eq`, `ne`, `in`, `notIn`, `exists`, `missing`, `gte`,
  `lte`, `contains`), optional `groupBy`, `metrics` (`count`, `countDistinct:<field>`, `sum`, `min`, `max`, `first`, `last`,
  `values`), optional `sort` and `limit` (default 25, at most 50). The result carries `totals` over the whole response and a
  `rest` row for groups past the limit; quote `totals`, never add rows up. A source's own `total` / `hasMore` come back under
  `siblings`. `min` and `max` take numbers or dates: a date (`2026-12-09`) or a date-time with a time zone
  (`2026-12-09T23:43:04Z`, `…+00:00`) is compared as a moment in time and returned exactly as the service sent it; a date-time
  without a time zone is skipped (it would be read in the hub's own zone), and a metric never mixes numbers with dates — the
  odd ones out are counted in `totals.skipped`.
- **Which services may aggregate is a per-service setting:** `configuration.aggregate: true` on the service's registry row.
  **Only an admin or the platform seed can set it** (`scripts/seed-aggregate-opt-in.ts`; `--revoke --apply` removes it). No hub
  tool can set it, and the seed opts in only platform-owned rows — a service registered by a user (a row with an owner) is
  refused, because an owner could later point it at another endpoint. The first services opted in are `greynoise-service`,
  `internetdb-service` and `abuseipdb-service`; adding another platform service is one line in the seed's list plus one known-answer
  call to confirm its response shape.
- **Always refused, whatever the setting:** internal services, Git-file and held-file sources, declared device or config sources
  (matched by endpoint), and any call made from a change leg — the platform's own checks read those results raw.
- **Every refusal is named** (`AGGREGATE_NOT_SUPPORTED` with a reason such as `not-opted-in`, `declared-source`, `change-leg`;
  `AGGREGATE_DISABLED` while the hub's switch is off). The hub never quietly returns raw data instead. An error after the call ran
  says `callCompleted: true`, so do not retry a tool that writes.
- **Status:** on at paichart.app since 2026-12-10. On your own install the hub switch (`HUB_AGGREGATE_ENABLED`) is **off**
  unless you set it to `true` in the hub's environment and restart; while it is off every `aggregate` is refused with
  `AGGREGATE_DISABLED`. Switching it on also adds the `aggregate` parameter to the `services` tool text every agent reads.
  Limits: 1 MB / 20,000 items in, 30 aggregated calls per user per minute.

## 6. Prompts

- **Find and run prompts:** `list_prompts()` lists them, and `prompt_command(command: '/prompt <name> key=value …')` runs
  one. In Claude Code they also appear as slash commands.
- **A plan built by a prompt:** `/prompt cloud_security_posture_plan` builds a whole project plan the way section 1 describes —
  one phase per cloud (AWS, Azure, Google Cloud), each against its own framework, 12 stages and 45 tasks with an approval gate per
  cloud. It creates records only; the MCP servers its tasks name are recommendations, not installed. Variables: `customer_name`,
  `clouds` (any of `aws,azure,gcp`), `customer_country`, `security_owner_email`.
- **Editing a prompt in the web app:**
  - A save takes effect at once.
  - The **examples** field must be valid JSON. Use an object of named examples:
    `{ "example_1": { "input": "…", "output": "…" } }`. Inside a string, write a line break as `\n` and escape quotes as `\"`;
    otherwise the save is refused as invalid JSON.
  - After editing, run the prompt once and read what it actually produced before calling it done.
