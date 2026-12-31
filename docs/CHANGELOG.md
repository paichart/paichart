# Changelog

User-visible changes to pAIchart, newest first. Each tagged release names the fixes and changes since the one before it. What
pAIchart still does not do is on [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

Version numbers of the pipeline protocols (for example `kubernetes-gitops 1.20.0`) are the texts the agents read. A run records
the version it used on each execution, so you can tell which text produced a package.

<!-- Drafted 2026-12-08 from the maintainers' series-cut ledger (entries 2026-12-03T05:27Z through 2026-12-07T16:29Z) and the
     2026-12-07/08 commits (artifact viewer, report:gate planning, cloud_security_posture_plan). Version and date set at tagging. -->
## v1.3.0 — 2026-12-31

### Added

- **Get started, where you need it.** After signing in you land on your projects. A new user finds a guide there: connect Claude Code
  or Codex with an API key, open a finished run, and what to ask first. It says whether Claude Desktop, ChatGPT and Gemini CLI can sign in on
  this install, and links to each maker's guide. It also introduces the two helper agents and how
  they work. It is always under **Help** in the profile menu. The welcome page after every sign-in is gone; its old address leads on.
- **Project list:** pages of 25 or 50, and a filter by result.
- **Support** links to the guides by what you want to do, instead of offering six files to download.
- The "Get the reports" chat request asks for one sentence in the ticket's note when a change package is attached: its rollback and checks were
  written by an AI agent and have not been run on a live system.

### Changed

- **Result column:** "Not started" (no agent has run) and "No pipelines" (agents ran, but not in a pipeline) replace the dash.
- A new API key made in **Get started** lasts 90 days.

### Fixed

- **Signing in no longer puts your name and email address in the page's address,** where they stayed in browser history and server logs.
- The "All quarters" choice in the project filters hid projects without a forecast date.
- On a demo project, the chat requests no longer offer a diff that could not be fetched.
- The copy buttons on Progress & cost also work on an install reached over plain `http`.

## v1.2.1 — 2026-12-30

### Security

- **An agent run no longer passes your sign-in to a connected service.** When a person calls a service they own, or share through a project,
  pAIchart sends a short-lived token that says who they are. An agent in a program that person started could have made the same kind of
  call (`workflow.execute`) and carried the token too. Now only a call from a person does; an agent's call goes ahead without it, and the
  result says why (`tokenWithheldReason`). Found in an internal review. We
  searched the saved results of our own agent runs and found none that had made such a call. **It matters to you if you
  registered a service that acts on the caller's token.**

### Added

- **New page: [Snowflake](SNOWFLAKE-SERVICE.md).** Asking questions of your own Snowflake data in the chat, as yourself.

### Fixed

- **The project list shows every project.** It loaded only the newest 50 and did not say so; older projects were still there, but could not be
  reached from the list. The two project pickers had the same limit and are fixed too.

## v1.2.0 — 2026-12-30

### Added

- **Progress & cost: one page for what a run made and what it cost.** In the web app, open **Projects** and click a project's **Result**.
  - **Reports:** the change packages, the program report and the plan, to read or download, under names that can go on a ticket. A run
    that was not released says so, and its file names start with `NOT RELEASED`.
  - **Ask in chat:** requests to copy into an assistant connected to pAIchart, with the ids filled in: get the reports, explain them, show
    the exact difference in each configuration file, and what the reviewers checked. It also says which file `H1`, `H2` and so on are.
  - **Cost by program:** model, tokens, cost, time and result for each program and each step in it, and the cost per released change. An
    estimate from token counts and list prices; your bill may differ.
- **Project list: a Result column** shows how each project's latest run ended.

### Changed

- **Project list:** the close date and the days left are one column. Right-clicking a project now offers **Progress & cost**, **Edit** and
  **Delete** (they were **View POV**, **Edit POV** and **Delete POV**). Clicking a project still opens its tasks.

## v1.1.1 — 2026-12-29

### ⚠️ Security: please update if more than one person signs in to your install

- **Project content now follows the project's access rule wherever it is read by id or listed.** Up to v1.1.0, a signed-in user could reach
  content of projects they are not in: files by MCP address, a run's results (`agent.results`, `agent.status`), three lists (MCP resources,
  automations, task activity), quick task search, and task recommendations. Found in an internal review. The hosted service was updated first.

### Added

- **`fetch` gives a download link for a file.** Fetching an artifact now also returns `metadata.download`: a link to the whole stored file,
  exactly as stored, valid for one hour for whoever holds it. Pass it to another tool instead of retyping the text. Treat the link like
  the file: removing somebody from a project does not cancel links already issued.
- **New page: [ServiceNow](SERVICENOW-SERVICE.md)** (in development).

## v1.1.0 — 2026-12-28

### ⚠️ Security: please update (2026-12-28)

Sign-in was hardened after an internal review. **Everybody who runs their own pAIchart should update,** above all where other people
can reach it, where Microsoft sign-in is on, or where registration is open. The hosted service was updated first. We found no sign
that any of this had been used there.

- **One account, one sign-in method.** An account opens only with the sign-in it already uses. A super administrator can switch it
  ([OAUTH-SETUP.md](OAUTH-SETUP.md), "One account, one sign-in method").
- **Registration** always confirms the email address, and never replaces an account that is in use.
- **A disabled account is refused** at sign-in, at session renewal, and with its tokens and API key. A web session already open ends
  within 15 minutes.
- **Access tokens are issued for this server only.**
- **Only a super administrator can create an API key for somebody else.**

**To update:** `git pull`, `npm ci`, `npm run build`, then restart both processes. The database
layout has not changed since v1.0.0. If you are still on v1.0.0, run `npm run db:seed` before the build: it adds the newer agent texts. If somebody can no
longer sign in, they used a second provider for the same address: see OAUTH-SETUP.md.

### Also new

- **Change packages, reviews and approval records are kept for 365 days** (90 before).
- **A bulk task update keeps a task's stored details.** On a finished task, or when it sent empty details, it could erase them, including
  who completed an approval gate.
- **A pipeline can only use a stage of its own project.**
- **Nobody sets a release result by hand.** Over MCP, only an agent run writes `programReleasable` and `qualityGate`.
- **Writing a spec: every change leg needs an approval gate after it** ([WRITING-A-SPEC.md](WRITING-A-SPEC.md) says why). The old example put the
  gate before the change, when there was no package to approve yet.

### Program reports

- **The program report opens with a section the platform writes: "How to understand and apply this change".** It comes from stored
  records, not from an agent: which leg report to read first, which task's package is the change (the Author task is named), the
  apply and undo steps for each leg (for Kubernetes, undo also deletes any object the change added), and who released each gate.
  Reviewer warnings close the report. Apply from the leg's change package, as before.
- **The program's summary is written by a new role, the Program Report Composer** (pov-program 2.3.2). In a pre-registered
  comparison it made no misstatement about validation, live state or gates in 21 reports; the previous writer misstated
  validation in 28 of 45. Program briefs no longer say a package is "approved".
- **A report run (an artifact-synthesis pipeline on its own) no longer shows change-package checks as failures.** Its results card
  says containment and rollback were not checked, because a report run has no change package.
- **A program leg with no Author step no longer reads as a blocking rollback gap.** pov-program 2.3.1 also stops at Step 2 when a
  fact it needs is absent, and names what was missing.

### Operating

- **`fetch` returns a whole report.** Fetching an artifact returned only about its first 200 characters, whatever its size. It now
  returns the stored text, up to 100,000 characters; a longer one says how much was returned and points to the web app.
- **`report:gate` waits for the plan.** Read while the program is still creating its legs, a plan gate now says "still planning"
  and counts nothing, instead of reporting a short plan as ready.
- **The artifact viewer opens a pipeline's `report.md`** instead of its `pipeline-index.json`.
- **A confidence score is read from the agent's own closing line.** A score quoted from a source no longer wins over it.
- **New prompt: `cloud_security_posture_plan`.** It builds a multi-cloud security posture project plan (AWS against CIS, Azure
  against NIS2 and ISO 27001, Google Cloud against Security Command Center and SecOps), one approval gate per cloud. It creates
  records only; the MCP servers its tasks name are recommendations to check before installing.

### Security

- **Agent runs act only on their own task.** An agent run sets run state, and completes or changes tasks, only on its own task or
  its own child; an approval task is never executed or given an agent, and a run cannot remove or pre-release a gate.
- **Every task and project write is tied to its project.** The phase, stage, parent and dependency ids a write takes, and the
  routes under a project's phases, must belong to that project; the project editor's save writes only that project's tasks and
  stages, and applies team changes only for someone allowed to manage the team.
- **The hub refuses an oversized answer from an external service** (`RESPONSE_TOO_LARGE`) instead of passing it on.
- Fourteen Dependabot alerts were cleared.

<!-- DRAFT 2026-11-30 (pipeline-harness, close-out D2b). Baseline: public export 0fad58d (= private bb94fcae3), the last export
     before the obligation-audit close-out began. Sources per line: the maintainers' series-cut ledger entries 2026-11-28T02:37Z
     through 2026-11-30T00:48:07.562Z, and the public commits b314711, 76e451a, dbcd3ed, 8c95a1d, dbbcb13. Date and tag to be set
     by the owner at tagging. -->
## v1.0.0 — 2026-11-30, first tagged release

The first release tagged in this repository. Earlier history is in `git log`.

### Security

<!-- Not-a-series-cut 2026-11-30T05:40:04Z and 06:23:31Z; public Dependabot #338-#345 fixed 2026-11-30T07:10Z. -->
- **Next.js 15.5.29.** Fixes three advisories in 15.5.28: an SVG rejection bypass in image optimisation, an HttpOnly cookie exposed
  through an internal response header on the Edge runtime, and cross-client response injection in a self-hosted Next.js
  application.
- **`@hono/node-server` 2.1.11 in the example services.** Fixes an unhandled connection reset during a WebSocket upgrade and a
  backslash in a request path read as a path separator. The MCP SDK pulls it in; the platform itself does not use it.
- The repository has no open Dependabot alert at this release.

### Runs and programs

<!-- Series cut (narrow) 2026-11-29T00:59:13.058Z, SYN-1 (1) and (2); live control PASS 2026-11-29. -->
- **A program leg whose last step failed no longer leaves the program waiting.** When a step of a program leg fails and nothing
  is left to run in that leg, the platform now ends the leg as failed, marks the tasks that depend on it, posts a comment naming
  the failed task, and the program reports not releasable. Before, the leg stayed in progress and the program waited on it
  indefinitely. A single pipeline (not part of a program) is unchanged: it waits for you to decide.
- **A task counts as part of a program only when a program created it.** Before, any pipeline whose stage name started with
  `Program:` was treated as a program leg, which could end or block the wrong task.
<!-- Series cut (narrow) 2026-11-30T00:48:07.562Z, CF9. -->
- **Rules in an agent template now reach the agent as written.** A rule containing `<` or `>` (for example *score >= 70 to
  proceed, < 50 escalate*) lost those signs, and a rule longer than 500 characters was cut without notice. Signs are now kept
  (only text that could open a tag is neutralised), the limit is 2,000 characters, and a cut rule ends with a visible
  `… [truncated]`.
<!-- Track C commit 60ae2a7c0, in the series cut 2026-11-29T19:12:59.966Z; live control card-program-containment-wording PASS. -->
- **The program task's result card no longer tells you to treat a missing value check as blocking.** The value check is
  computed per leg, never for the program as a whole; the program's card now says *not computed at program tier (each leg's
  card carries its own)*.
<!-- Not-a-series-cut 2026-11-28T02:37:01.691Z (deploy 9fd1c523f). -->
- **Updating a project's metadata keeps the keys you did not send** (`pov.update`, and saving a project in the web app). A key
  sent as `null` is removed. Before, the metadata you sent replaced the whole stored object.
<!-- Not-a-series-cut 2026-11-28T08:17:17.370Z (deploy 71dae837d). -->
- `team.performance` shows *Average Duration: N/A (not computed by the platform yet)*, without a pointer to an issue that does
  not exist.

### Pipeline protocols (what the agents read)

<!-- Series cut 2026-11-29T19:12:59.966Z, Track C, "What changed (ten)"; lab Track C stage 1 SHIP x5; live controls in D2. -->
- **pipeline-orchestrator 3.19.0** (every pipeline): a pipeline that stops because one of its steps failed now deletes the
  services it registered, as it already did on its other stops, and inside a program it says that the platform ends the leg.
  The rule on which pipelines must have a reviewer is stated as a property instead of a count.
- **pov-program 2.3.0** (programs): the planner reads your spec files by the route its own guidance gives, the Git file
  source, and no longer names the browser service for it. A leg's description carries a service descriptor URL only where the
  plan gives one. Two instructions that ran together for want of a full stop are separated.
- **kubernetes-gitops 1.20.0**: the leg registers your read-only cluster service by its descriptor URL alone, so the platform
  can tie the cluster reads to your `## Config sources` line and the drift check is computed. A `## Consumed Values` block is
  stated to be a JSON array even for one value. A changed `generation` or `revision` counter is not taken as evidence of what
  caused a difference. A selected set of values (a host list, for example) is published as a derived value, so it is checked
  like any other.
- **terraform-iac 1.18.0**: a `## Consumed Values` block is stated to be a JSON array even for one value (a single object could
  not be read).
- **network-provisioning 1.28.0**: the safety section now agrees with the rest of the text — a declared device whose source
  cannot be read leaves the leg at needs-revision (it said the leg stops). The long section on producing a value without
  changing any device is replaced by a pointer to the value leg (`network-derivation`), which is the route for that work.
- **network-derivation 1.3.2**: a sentence about an AS-number path that does not exist is removed. Behaviour is unchanged.
- **observability-config 1.13.0**: the text no longer names the tools of our own lab service; for each read it uses whichever
  tool your service's descriptor offers.
- **artifact-synthesis 1.5.0**: the chain runs one way (the editor does its own review pass; the reviewer's list is a finding
  at the gate, not a hand-back). The Publication Reviewer now ends with the same verdict block as every other reviewer, and
  *READY* means a rating of 9/10 or more.

### Installing and documentation

<!-- Public b314711 (= private 68bdc1abe, f9bf7a340, Track A), 76e451a, 8c95a1d, dbcd3ed, dbbcb13 (= private 05db344fa, bd2c852ed). -->
- **INSTALL step 9b's browser check fetches a public service descriptor.** The hub refuses a browser read of the pinned Git
  file source, so the old check of the first-run spec always failed. Step 9c reads the first-run spec through the Git file
  source, the route the planner uses. Step 10's example uses `context7-docs`, which step 9 registers.
- **FIRST-RUN** explains how gates work, how to follow a run in the web app, and the measured cost of the first run;
  report reads go through the web app first.
- **READING-A-RUN** explains three result-card lines that look like failures on a successful run.
- **INSTALL** is verified again by a fresh install (2026-11-28).
- **README** rewritten around the recommended install (Claude Code from inside the repository with the two agents); the quick
  start installs `git` and `curl`, puts `~/.local/bin` on `PATH`, and does INSTALL step 3's Docker block first.
- **Verification pack:** the published caching figures are re-measured (2026-11-28).
- New: this changelog and [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

### Operator tooling

<!-- Not-a-series-cut 2026-11-28T02:37:01.691Z (ca64fb74a) and 2026-11-28T21:45:03.110Z (05db344fa). -->
- `npm run report:gate`: at the plan gate it names each change leg's files from that leg's own sources block (it printed
  *none* for every declared leg); a leg that has not finished prints one *not finished* line instead of failed checks.

### For contributors

<!-- Track A, not-a-series-cut 2026-11-28T06:43:23.398Z; in public b314711. -->
- Two guard tests: agent-facing text must not name our lab's own services or tools (`test:no-rig-identifiers`, which no longer
  skips bold lines), and every protocol that consumes a published value must state the `## Consumed Values` contract
  (`test:consumed-values-family`).
