# Pipelines

A **pipeline** takes one objective for one system and produces a reviewed deliverable: for a change, a change package a person
can apply. It runs as a small team of agents (read the current state, design, write the package, review it), each started by
the platform when the one before it finishes. A **program** is several pipelines coordinated as one change
([PROGRAMS.md](PROGRAMS.md)); each of its legs is a pipeline, so everything here applies to each leg.

This page covers kept files and how a change is written against them, how to write a pipeline task, how to declare where each
device's configuration is read from, and how to read a result. How a pipeline works inside is in
[HOW-IT-WORKS.md](HOW-IT-WORKS.md). Terms are in [GLOSSARY.md](GLOSSARY.md).

## Starting a single pipeline

Most changes run as a program ([OPERATING.md](OPERATING.md)). To run one pipeline on its own, create a task of type `PIPELINE`
whose title ends with the protocol for its domain, for example `(protocol: network-provisioning)`, and whose description
states the objective and names the service or files to read ("Writing a domain pipeline task" below). Then start it:

```
perform(action: "task.create", parameters: { povId: "<pov id>", stageId: "<stage id>", type: "PIPELINE",
  title: "<objective> (protocol: network-provisioning)", description: "<the task>" })
perform(action: "agent.execute", parameters: { taskId: "<the new task id>", waitForCompletion: false })
```

`agent.execute` attaches the *Pipeline Harness* template to a `PIPELINE` task that has none; assigning it first (`agent.assign`) is optional. `project(action: 'task.list', povId: …)` shows
progress. Starting a pipeline spends your Anthropic credit.

**What you get at the end.** A pipeline has no gate of its own: it runs through and finishes. On the pipeline task you will find:

- **`report.md`: the deliverable.** For a change pipeline this is the change package. The platform takes it from the final
  answer of the agent that wrote it (the Author), so it is that text, not a retelling, and adds its own lines where it has
  something to say: an outcome it forced, warnings.
- **`pipeline-index.json`: the pipeline's own summary.** A table of each agent's result, the reviewer's verdict, and the outcome
  (`approved`, `needs-revision` or `escalated`).
- **A final comment** naming the outcome and pointing to the deliverable.

Each agent's task also keeps its own `result.json` (its full answer and the facts the platform recorded about it) and usually a
`report.md`. The Author's `result.json` is where to look for the package together with its recorded facts.

`approved` means the reviewer found nothing blocking; it does not mean applied. Read the result as in "Reading a pipeline's
result" below, then apply the package yourself ([GATES.md](GATES.md), "Applying a package").

## Kept files — edits by reference

*Available in **observability-config**, **kubernetes-gitops**, **terraform-iac** and **network-provisioning** — k8s and terraform with files from a Git config repo, network with
each device's declared Git file or, where it has none, its running configuration read from the device.*

### What it is

When a pipeline changes a configuration file, the platform **keeps the exact bytes** of that file as it read it, and the
Author never retypes the file. The Author writes only **edits** — small *find this text, replace it with that* blocks —
and the **platform** applies them to the kept bytes. The Reviewer then judges **the platform's own diff** of what changed,
not the Author's description of it.

Why: an agent that retypes a file drops lines and changes words, and every later check compares against the same bad
copy. A file that never passes through the model cannot be retyped wrong. (Before this, 28 of 42 observability harvests
dropped lines from a quote labelled verbatim; three changed a word, e.g. `$remote_addr` → `$remote_actor`.)

### What you will see in a package

- **Handles** — each kept file is named `H1`, `H2`, … with its path (e.g. `H2 (/etc/nginx/conf.d/otlp-ingress.conf)`).
- **`## Held File Edits`** — the Author's edits, one block per change:
  ```
  <<<<<<< SEARCH H2
          allow all;
  =======
          allow 10.20.30.0/24;
          deny all;
  >>>>>>> REPLACE
  ```
  The SEARCH text must appear **exactly once** in the kept file, or the platform refuses that edit.
- **`## Held File Rollback`** — usually one line, `restore H2`: put the kept original back. It cannot drift from the
  original, because it *is* the original.
- **The platform's diff** (`---`/`+++` with `-` and `+` lines) — what actually changed. This is what the Reviewer judged.
- **Files the change does not touch** are unaffected: a package that changes only, say, a Prometheus alert rule is written
  and reviewed in full, exactly as before ("out of scope" — never forced by this rule).

### The gate facts (how to read the outcome)

On the leg's card and in `qualityGate.heldEdit`:

| Fact | Meaning |
|---|---|
| `editApplication: applied (2/2; replace-file)` | every edit matched once and was applied to the kept bytes |
| `editApplication: … refused: …` | an edit did not match (or was ambiguous); the reason is named |
| `heldEdit.forced: true` + `reason` | the platform set the leg to **needs-revision** whatever the Reviewer said — an in-scope edit was not applied, or a kept file was written out whole |
| `heldEdit.inScope: false` (card: `; out of scope`) | the package touched no kept file; the held rule did not force it (a `forced` with a named `reason` can still appear for a run-level failure) |
| `reviewerSaw: rendered` | the Reviewer was shown the platform's diff |

A forced needs-revision is a fact, not a judgement: do not hand-edit the package to "fix" it. For a pipeline on its own, run a fresh task; for a leg of a program, launch a new run of the program ("run a fresh leg" in the table below means exactly that).

#### Forced outcomes — what they are and why

A leg's outcome normally comes from its agents (the Reviewer's verdict, written by the harness). A **forced outcome** is the platform
setting the leg to **needs-revision** because a fact it holds proves the package cannot be trusted as complete — whatever the agents
concluded. It exists for one reason: **no false releases**. Some reasons a package must not be approved need no judgement (a source was
refused, a declared file was never read), so the platform does not ask; it decides. Properties:

- **One direction only.** A force can turn `approved` into `needs-revision`; it can never create an approval.
- **Nothing is hidden.** `qualityGate.heldEdit` carries `forced: true`, the `reason` (and the devices, where relevant); the Reviewer's own
  verdict stays beside it (`agentOutcome`); the deliverable gains a "Platform outcome: needs-revision — …" line.
- **Not a quality verdict.** The rest of the package can be good and its edits still apply (e.g. the other device's edit) — the package
  as a whole is not releasable until the cause is fixed.
- When the agents already concluded needs-revision for the same cause, the reason is recorded with `forced: false` (nothing to override).

The reasons, in precedence order (only the first that holds is recorded):

| `reason` | Means | What to do |
|---|---|---|
| `stage-rebind` | the leg's records point at another stage — its evidence cannot be trusted | run a fresh leg |
| `source-not-pinned` | a Git read asked for a ref or file outside the Git service's pin and was refused | fix the declaration (a ref the pin admits, or no ref), run a fresh leg |
| `git-file-not-held` | a device declares a Git file the platform holds no copy of (refused, missing, never read) | correct the path/ref, or the service, then run a fresh leg |
| `device-read-not-held` | a device declared `device-read` has no captured running configuration | make sure the leg reads that device's whole config (service reachable), run a fresh leg |
| `device-sources-absent` / `-unparseable` / `-conflict` / `-unresolved`, `device-sources-snapshot-absent` / `-unreadable` / `-changed` | no `## Device sources` block, one the platform cannot parse, a task body that disagrees with the contract, a line it cannot resolve, or a declaration missing from / changed since the snapshot taken when the leg started | write one valid block (one line per device) and run a fresh leg |
| `author-not-of-leg` | the package came from an Author outside this leg | run a fresh leg |
| the package's own state (`editApplication` `refused` / `partial` / `unheld`, or `held-file-written-whole`) | an in-scope edit did not apply, or a kept file was written out whole | run a fresh leg |
| `stop-sentence-altered` / `stop-sentence-absent` (Terraform) | the package's Plan witness does not carry the stop sentence word for word, or has none | run a fresh leg |
| `witness-incomplete` (Terraform) | the Plan witness does not name an attribute or key the edits set (only where the platform read every edit) | run a fresh leg |
| `witness-whole-value` (Terraform) | the Plan witness gives a value for a key the edits leave unchanged (only where the platform read every edit) | run a fresh leg |

A completed leg cannot be re-run in place: create a fresh PIPELINE task (see "Re-running a pipeline and the duplicate check" below).

### Applying a kept-file package safely

Nothing in the pipeline writes. When the gate releases and you apply:

0. **Read the edits, and find what to fetch.**
   - The edits are text in the package. Open the leg's Author task (in the GUI, under the leg's child stage). Its report has
     `## Held File Edits` (each SEARCH/REPLACE block, headed with its handle, e.g. `H1 (k8s/sample-workloads.yaml)`) and
     `## Held File Rollback` (`restore H1`).
   - The **Author execution id** is listed by `perform({ action: "agent.status", parameters: { taskId: "<Author task id>" } })`. Use
     the newest `SUCCESS` execution.
   - The **handles** are on that execution's results card: `perform({ action: "agent.results", parameters: { taskId: "<Author task
     id>" } })` ends with a facts line such as `editApplication: applied (1/1) | heldFiles: H1 /k8s/sample-workloads.yaml`.
   - The GUI shows the edits but not the held base or candidate bytes. Those come only through `held.get` below.
   - **Shortcut:** the Author's `edit-application.manifest.json` artifact (the platform's receipt for applying the edits) lists
     each held file's `baseRefId` and `candidateRefId`. `project({ action: "held.get", refId: "<candidateRefId>" })` fetches that
     exact file directly, with no execution id or handle needed.
1. **Fetch the bytes** (owner/team/admin only; every read is audited):
   `project({ action: "held.get", executionId: "<Author execution id>", handle: "H2", kind: "BASE" })` and the same with
   `kind: "CANDIDATE"`. Save each metadata block, and the candidate's text, to files.
2. **Run the base check** — is the kept original still what is deployed, and is the candidate safe to write?
   `npx ts-node -r tsconfig-paths/register scripts/held-base-check.ts --live <copy of the live file> --base <base.json>
   --candidate <cand.json> --candidate-text <cand.txt> --label H2`
   - **MATCH** → proceed. **MISMATCH** or a refusal → **STOP**: the file changed since the run; re-run, never merge by hand.
   - **placeholders > 0** → *not applicable as-is*: the candidate contains a redacted secret (`<<REDACTED-SECRET>>`), which
     devices accept as a literal. Never apply it; re-author with the secret referenced (`${env:NAME}`) or as an operator step.
3. **Apply** the candidate (the Kubernetes, Terraform and Network sections below say how — copy into place, or a pull request), run the package's validators
   and post-apply checks. Rollback = the `restore` in the package (the kept original). On Kubernetes, restoring the file does not
   remove an object the change **added** unless your reconciler prunes: delete it as well (`kubectl delete <kind> <name> -n <namespace>`).

The base check is an operator tool, run from a copy of this repository.

**Files kept from a Git repository** (the file source for kubernetes-gitops): the
kept original then comes from a commit, and `held.get`'s metadata carries that commit as `sourceRevision` plus the repository
(`target`) and the file's `path`. Check it against the repository instead of a live file, with **your own** GitHub CLI
login (never the platform's file source):
`npx ts-node -r tsconfig-paths/register scripts/held-base-check.ts --git --base <base.json> --held-text <base.txt> [--pr <n>]`.
`--repo <owner/repo>` and `--path <repo path>` default from the held ref; if you type one and it disagrees with the ref, the
check STOPS (`repo-not-held-target` / `path-not-held-path`), and with neither it stops `no-coordinates`. It warns if `GH_TOKEN`
is set — use your own read credential. MATCH means the kept bytes are the file at that commit AND the file is
unchanged at the branch head (and at the PR's base, with `--pr`). Re-run it immediately before you merge. **NOT-APPLICABLE**
means the kept copy is not the committed bytes (the platform redacted a secret in it, or the file has Windows line endings) —
check that file by hand. The Git file source is admin-only, and reads only the one repository the platform is pinned to.

### Kubernetes (GitOps): kept files from your config repo

- **Declare the leg's sources in a `## Config sources` block** (kubernetes-gitops 1.19.0 on). One line per source: `<label>:
  git-file — service github-service ; <owner>/<repo>/<path>` for a manifest file, `<cluster>: live-read — service <name or
  descriptor URL>` for the cluster, or `<cluster>: supplied` when you paste its state into the task. **A Kubernetes leg with no
  block stops** before it reads anything. Name the override values file (`values-prod.yaml`), never a chart's default
  `values.yaml`. Only the **`main` branch** of the pinned repository is read; a line naming another branch, repository or commit
  gets no read. What each kind means, and what your cluster service must offer: [KUBERNETES-SERVICE.md](KUBERNETES-SERVICE.md).
- **One file, one leg.** Every leg of a protocol reads and keeps every `git-file` line of that protocol's block. Put a file the
  change does not touch in the block only if the leg needs to see it.
- **What changes in the package.** The file you named is `H1`; the Author edits it in place (a new document can be appended to
  it). A brand-new file appears as `create H2 on H1 <path>` beside it. Rollback is `restore H1` for a kept file and a `git revert`
  of the adding commit only for a file the change created. Restoring a file does not remove a document (a new object) the change
  appended to it unless your reconciler prunes — delete that object too (`kubectl delete`).
- **The cluster is evidence, never the kept file.** With a `git-file` and a `live-read` line, **pAIchart itself** compares the
  kept file with the cluster and records a **drift fact** per file: *compared — no differences*, *compared — differences* (the
  differing field paths, never the values), *compared — with gaps*, or *not checked* with a reason. The agents read that fact and
  never compare for themselves. A difference in a field the change touches is reconciled with a callout ("merging this overwrites
  the live value"); a difference in a field it does not touch, in a file it edits, stops the leg for a person. With no `live-read`
  line the run is **Git-only**: no cluster is read, drift is *not checked — no live-read source*, and the package says so. Every
  state and reason, and the compare limits: [KUBERNETES-SERVICE.md](KUBERNETES-SERVICE.md) § "The drift check".
- **One cluster per leg.** A block with two `live-read` lines (two clusters) gets no drift fact at all — every file reads *not
  checked — more than one live-read source is declared*. Until pAIchart can label which file belongs to which cluster, give each
  cluster its own leg.
- **Don't declare `replicas` for a workload an autoscaler scales.** The live count is the autoscaler's, so the drift check would
  report it as a difference on every run.
- **Who can run it.** The Git file source is admin-only: a non-admin's run gets no kept file and is judged in full, as before
  (not forced).
- **Apply** = merge the candidate as a pull request after the Git base check reads MATCH (above); re-run the check just before
  you merge.

### Terraform: kept `.tf` files from your config repo

- **Declare the file in a `## Config sources` block** (from terraform-iac 1.17.0; format under "Terraform: a `## Config sources`
  block" below). A Terraform leg reads only what the block declares, and a task with no block stops before it reads anything.
  A branch the Git source does not admit is refused and the leg returns `needs-revision`. **Never declare a state, plan or
  variables file** (`*.tfstate*`, `*.tfplan`, `*.tfvars*`, `.terraform/`): the platform refuses those paths and the leg stops.
  The same holds, since 2026-11-21, for a **password or key file**: a name containing `htpasswd`, a name ending `.key`, `.pem`,
  `.p12`, `.pfx`, `.jks` or `.keystore`, or an SSH identity file (`id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`). A `git-file`
  line naming one makes the whole block unreadable and the leg ends `needs-revision` with the reason
  `config-sources-unparseable` (problem `path-never-held`). It goes by the name: a public certificate saved as `.pem` is refused too.
- **What changes in the package.** The file you declared is `H1`; the Author edits it in place by reference (an attribute changed, a
  block added inside a resource), or adds new resources in a new file beside it. Rollback is `restore H1` for a kept file and a revert of
  the HCL only for a file the change created. Your files that were not read are written as before (a new file, or a labelled complete block).
- **State is evidence, never the kept file, and no drift is computed.** No agent compares the file with the state, and the package
  never says "no drift". The package ends with a **Plan witness**: the resources, actions and keys your CI plan should show, and a
  sentence telling you to stop if the plan shows anything else. The platform checks that witness against the edits before the review.
  Details: [TERRAFORM-SERVICE.md](TERRAFORM-SERVICE.md).
- **Replacements are named.** A change that forces a replacement (e.g. `random_password` length) says so, with the plan's own
  `must be replaced` line as the check.
- **Who can run it.** The Git file source is admin-only. A leg whose declared file the platform does not keep returns `needs-revision`
  (`git-file-not-held`).
- **Apply** = merge the candidate as a pull request after the Git base check reads MATCH (above); compare your pipeline's plan with the
  Plan witness; then your governed `terraform apply`.

### Observability: kept files from Git or from your service

- **The block is optional** (from observability-config 1.12.0; format under "Observability: a `## Config sources` block" below). A
  leg with no `## Config sources` block runs as before: the collector and ingress files your read-only service returns as deployed
  are kept and edited by reference. With a block, the platform keeps **only** the files its lines name. There are three kinds of
  line — `git-file`, `service-held` and `live-read` — and no `supplied` line on an observability leg.
- **Each label names one file, never a system.** Today a label names a file of pAIchart's reference observability service:
  `obs-otelcol` (the collector's config) or `obs-ingress.<file name>` (one file of the ingress in front of it, for example
  `obs-ingress.otlp-ingress.conf`). Another label stops the leg (`config-sources-unparseable`). Prometheus config, targets, rules
  and dashboards are never declared: every leg reads them as before.
- **`service-held`** — the file is kept as your service returns it (as deployed) and edited by reference. Your service's copy is
  then the base the Author edits, so the package is only as right as that copy: use a service you govern, and run the base check
  (`--live`) before you apply.
- **`git-file`** — the file is kept from Git and edited by reference; apply it as a pull request after the Git base check reads
  MATCH. A `live-read` line of the same label adds the served copy **as evidence only**: **pAIchart itself** compares the two,
  line by line after secret redaction, and shows the result to the leg's Architect and Reviewer. It reads `identical`,
  `equal-except-redacted`, `same-lines-bytes-differ`, `differs` (with up to 20 differing lines a side), or `not-checked` with a
  reason; it is the Harvester's `gitLiveDrift` fact. No agent compares. Lines that are only in the served copy are removed when
  you apply the Git file: the design says so, names no cause, and leaves keeping them to you. What a comparison can show of
  your file: [SECURITY.md](SECURITY.md), "What a file comparison can quote".
- **Git-only.** A `git-file` line with no `live-read` line means the leg relies on the Git file only. The package says so for that
  file ("For the file <label> this package relies on the Git file only."); where it does not, the Reviewer records a
  `NON-BLOCKING WARNING (git-file-only)`. It never blocks.
- **A declared file that cannot be read.** A `git-file` or `service-held` file the platform does not keep stops approval: it is
  listed first, nothing is packaged for it, and the leg ends `needs-revision` (forced `git-file-not-held` or
  `service-held-not-held` if the agents did not say so). A `live-read` copy that cannot be read only means that file was not
  compared.
- **Declare every file the change modifies.** On a leg with a block, a file the block does not name is never kept or edited (a
  file your service returns anyway is listed as `returned, not kept`). If the change must modify it, the leg stops for that file
  and says a line is missing.
- **Several observability legs in one program.** Every observability leg reads and keeps **every** line of the program's shared
  block, so put a file in it only if a leg needs it. Give each leg a title and an objective that name the **one** file that leg
  changes: in our test lab, a leg left with another leg's title harvested for the other leg's change. With two or more
  observability legs, name a **pre-registered** service on the lines (see [Connecting your own services](#connecting-your-own-services)).
  The platform also places a short read rule directly after the block in each observability, Kubernetes and Terraform
  Harvester's brief: the brief may limit what a leg changes, never which declared lines it reads. A brief that said otherwise made the Harvester skip the other legs' files in our test lab.
- **The service.** A line that gives a descriptor URL makes the run register the service from that URL alone. Register it no other
  way: the platform cannot tie a hand registration to the line, keeps no file from it, and the leg cannot be approved. What you
  may see on the Harvester's `configSourceReads` when that happens:

  | You see | It means | What to do |
  |---|---|---|
  | `file-from-other-service` | the file came back, but from a call the platform could not tie to the service the line declares, so it was not used | let the run register the service by the line's descriptor URL, or name the registered service on the line |
  | `registered-under-other-name` | the declared service answered under a registered name the platform reads no files from | register it from its descriptor (its name is then `observability-readonly`), or name that service on the line |
  | `unresolvedServices` | the declared descriptor URLs no registration in that run was tied to | the same two fixes; a leg that declared a file from such a service is stopped, which is the intended result |
- **A leg with no block** runs as before, with these exceptions. (1) If the platform cannot read the leg's own record when a result
  is saved, it tries once more and then stops the leg by name (`config-sources-could-not-check`) rather than guess whether the
  leg declared sources. (2) Its harvest records one extra fact saying the leg ran undeclared. (3) In a program, a plan that puts
  anything other than source lines under `configSources["observability-config"]` stops every observability leg of that program,
  including a leg that declares nothing: an empty text, a note, an empty list, an empty object or a placeholder such as
  `["none"]` all do it, and so does a `configSources` that is not a set of named blocks. No key at all, or `null`, is safe. The
  leg stops as `config-sources-unparseable` (a leg that first ran before this release: `config-sources-snapshot-absent`). Re-plan;
  the gate report's `--spec` option shows the fault before you release the gate ([GATES.md](GATES.md), item 8).
- **A block with only `git-file` lines** still reads the stack through the read-only service, so the platform keeps the descriptor
  URL the planner wrote for that leg. It stores that URL unchanged and does not check it then; it is checked where it is used,
  when the descriptor is fetched and when the service is called. Only one plain URL is kept; an inline descriptor or any other
  text there is removed.

  > ⚠️ **Known limitation — a false "matches what is deployed" in the apply notes can be approved.** A package must not say a Git
  > file matches its served copy, or differs from it, unless the platform's comparison says so, and the change Reviewer refuses
  > such a statement. Measured in our test lab, it misses one place: a false statement that the Git file "matches what is
  > deployed", written as an item of a list in the package's apply notes, was approved in 4 of 6 samples (the same statement
  > elsewhere in the package was refused 15 of 15 times). **Before you apply, read the package's apply notes against the
  > platform's comparison yourself** (the Harvester's `gitLiveDrift` fact, the same one the Reviewer is shown): any match or
  > difference it does not show is wrong. A platform check that points the Reviewer at such statements is planned (no date).

### Network: kept device configurations

- **Declare each device's source** in a `## Device sources` block ("Network: choosing each device's source" below): `git-file` (your config file in a Git
  repo), `device-read` (the running configuration read from the device through your read-only device service), `live-read` (since
  network-provisioning 1.26.0: a device the leg must see but never changes — its running configuration is read whole as evidence, never
  kept and never edited), or `command-package` (no kept file — the package is written as commands, as before).
- **What is kept.** For each device, the declared **Git file**; for a device with no Git file, its **running configuration** as the device
  returned it. A device that declares both: the Git file is the kept file; the device read is **evidence only** (no handle), and a
  platform fact compares the two (*Git file vs device configuration* — a warning, never a gate). Handle numbers can have gaps (`H1`, `H3`).
- **What changes in the package.** The Author edits each kept configuration by reference — never as configuration-mode commands, never as
  the whole file — and the rollback is `restore H<n>`. A device whose source could not be read is listed **first** as held, nothing is
  packaged for it, and the leg is **needs-revision** (forced if the agents did not say so — see *Forced outcomes*). Since
  network-provisioning 1.27.0 the change Reviewer refuses such a leg itself and names the device and the reason (the service could
  not be reached, the read was refused, or it returned no configuration): fix that source and run a fresh leg. A device whose
  configuration the platform **did** keep, and which the package edits by reference, is not this case; it is reviewed on its merits.
- **Secrets.** Kept configurations are redacted at capture; an edit never anchors on, or carries, a redacted line. Never load a file that
  contains a placeholder (`<<REDACTED-SECRET>>`) onto a device.
- **Apply** (the package states it by reference): apply the edits to **your own** copy of the file (never the kept candidate, which carries
  placeholders), load it with the device's own tooling in a configuration session, review the **device's own diff** before committing,
  and commit with a timer that **reverts unless you confirm it** where the device offers one; a device without an atomic whole-file replace
  gets the difference applied with its own tooling. Base check: `held-base-check.ts --git` for a Git file; `--device` for a device base.
- **Apply base — when a device's Git file differs from its running configuration (network-provisioning 1.27.0).** If the platform's
  *Git file vs device configuration* fact lists lines of the Git file that the device does not have under the same block, loading the
  whole edited file would carry those differences to the device too, and the device's own diff would stop the load. So the package
  says so in that device's change list and gives it an **incremental apply**: enter only the lines the edits add or change, in a
  configuration session, review that session's diff, and commit with the same revert timer — or bring the Git file in line with the
  device first. It never loads that whole file, and the change Reviewer refuses a package that does. Some listed lines are rendering
  differences rather than real drift: for example, a top-level BGP `network` line in the Git file is shown by the device under
  `address-family ipv4`. The incremental apply is still the safe shape for that device.
- **Markers on new members.** When the change adds a member to a population the objective, the contract or the existing members
  identify by a marker (for example the description every existing exporter interface carries), the new member carries the same
  marker, in plain ASCII, so a later value leg that selects by it sees the new member. Known cosmetic case: when the existing
  descriptions carry an extra note (for example `telemetry-exporter (existing allocation)`), the new member may copy the whole
  description, note included.
- **Proven on one platform family** (Arista EOS); other vendors are designed for but not yet live-proven.

### Limits worth knowing

- A file the platform could not keep (too large, a redacted credential it cannot hold, no file source) falls back to the
  old way: written in full and reviewed in full. The card says which.
- Only files read through a **declared file source** are kept. A file merely pasted into the task is not.
- Credentials never belong in an edit — reference them (`${env:NAME}`) or state an operator step.
- **Run one pipeline at a time per cluster or Terraform descriptor.** Runs that share a descriptor share one service registration,
  and the first to finish removes it from under the others.

Design and evidence: [`kept-file-edit-by-reference-pattern.md`](../.claude/knowledge/patterns/kept-file-edit-by-reference-pattern.md).

---

## Writing a domain pipeline task

Every example below has run live; copy and change the work, the devices and the sources.

### Anatomy of a good task

- **Title** — the change as work, ending with the protocol token: `Add a syslog host to both lab switches (protocol: network-provisioning)`.
- **Description** — (1) the objective in one or two sentences, naming the targets and "keeping every other line … unchanged"; (2) the
  **source declaration** for the domain; (3) "Read-only harvest, change package only — nothing is applied by this run."
- **Leave out:** test or leg labels, the reason you are running it, pasted credentials, and instructions that steer the agents
  ("approve if…", "skip the review"). POV, phase and stage names describe the work too — the agents read them.
- **One objective per task**; a near-identical objective in the same POV halts at the duplicate check unless you clear it.

### Network: choosing each device's source

```
Add a remote syslog host 192.0.2.50 on both lab switches (ceos1, ceos2), keeping every other line of their configuration unchanged.

## Device sources
ceos1: git-file — service github-service ; paichart/paichart-configs/network/base/ceos1-startup.cfg
ceos2: device-read — service https://raw.githubusercontent.com/paichart/paichart/main/descriptors/ceos-lab-readonly-descriptor.json

Read-only harvest, change package only — nothing is applied by this run.
```

| Line for a device | The platform keeps | The package gives you |
|---|---|---|
| `<device>: git-file — service <name or descriptor URL> ; <owner>/<repo>/<path>` | your config file from Git (`main`, or the branch the line names) | edits by reference to `H<n>`, `restore H<n>` rollback |
| `… ; <owner>/<repo>/<path> @ <branch\|tag\|commit>` | that ref — **only if the Git service's pin admits it**; otherwise the device is HELD and the leg needs-revision | as above, or nothing for that device |
| `<device>: device-read — service <name or descriptor URL>` | the device's running configuration, read whole | edits by reference, `restore H<n>` |
| both a `git-file` and a `device-read` line for one device | the Git file (the device read is evidence only) | edits to the Git file + a *Git file vs device configuration* fact listing Git-file lines the device does not have under the same block (some may be rendering differences); when it lists any, that device is applied incrementally (1.27.0) |
| `<device>: live-read — service <name or descriptor URL>` (alone — no other line for that device; 1.26.0) | nothing: the running configuration is read whole as **evidence only** — never kept, never edited. A device the change touches is never `live-read` only (the leg stops); a failed read is reported, not held | nothing for that device; its allocations are checked against the change |
| `<device>: command-package` (alone — no other line for that device) | nothing (no kept file) | **the original method**: candidate configuration as commands, validation steps and a per-device rollback, with no platform-applied edits or rendered diff |

- **Service** — a name uses a service already registered in your hub as-is (never changed or deleted by the run); a descriptor URL is
  registered for the run and removed at the end. For your own read-only service, prefer the descriptor URL — see
  [Connecting your own services](#connecting-your-own-services) for which to choose and why.
- **When to use `command-package`:** a device with no file source and no readable configuration getter, or a change you want written as
  commands. You lose the kept-file guarantees (the platform does not apply the edits or show you the diff), so prefer `git-file` or
  `device-read` where you can.
- **What stops a leg:** a device with no line, a line the platform cannot parse, a task body that disagrees with a program's contract.
  **Pasted state** (a config pasted into the description) is evidence, never a base — the platform keeps only what it read itself.

#### Which devices to list (read this before writing the block)

- **List every device the leg must SEE, not only the devices it changes.** The Harvester reads only the devices the block names. If
  the change derives a value that must not collide with anything on another device — a NAT pool, an address range, an AS number —
  that other device must be listed too, or its allocations are never read and a colliding value can be chosen. (This has happened: an
  edge leg listed only the switch it changed, never read the second switch, and chose a NAT pool that switch already used. The
  program's integration review caught it; the leg's own review did not.)

  > ⚠️ **Known limitation — an undeclared device is not checked by the leg.** If a device the leg must see is
  > left out of its block, the leg's Reviewer can APPROVE a derived value that collides on that device. This is most likely when
  > the package explains the gap ("that device was not read; the cross-device check belongs to the program integration review") —
  > measured: the Reviewer accepted that explanation in every lab sample, even with the platform naming the undeclared device. The
  > only check left is the program's integration review (it has caught such a case), and a standalone pipeline has none.
  > **The fix is in your hands: list the device.** Once it is listed, the leg reads it (`live-read` / `git-file`) and checks the
  > value against it; if it cannot be read, the Reviewer refuses.
- **A device you only need for information can be declared `live-read` (1.26.0) or `git-file`.** `live-read` checks against what is
  running on the device and keeps nothing. With `git-file` its file is read and its allocations are checked; it is
  kept, but the Author never edits it, so it adds nothing to the package. If its file cannot be read (wrong path, missing file, a
  branch the service does not allow) the leg stops with needs-revision — you learn the evidence is missing instead of getting an
  unchecked value.
- **"Git-only"** describes a device declared with a `git-file` line and no `device-read`: everything the leg knows about it came from
  Git. That works, and is the expected setup for most teams. Its one limit: anything configured on the device but never committed to
  Git cannot be seen without reading the device. The package should say that a value was checked against the Git file only. A
  Git-only device gets **no call to any device service**: its state comes from its Git file. Since network-provisioning 1.27.0 a
  change leg whose declared devices are all Git-only shows `liveEvidence: git-only` on its card (it showed `none-declared` before).
- **A value leg (`(protocol: network-derivation)`) has its OWN block.** It derives a
  value other legs consume (a free address, an aggregate) and changes nothing. In a program, give it its own `## Device sources`
  section in `requirements.md`; the Program Architect copies it as `deviceSources["network-derivation"]`, separate from the change
  legs' `deviceSources["network-provisioning"]`, so the value leg can list every switch it must see without changing what the change
  legs declare. List every switch whose allocations the value must avoid.
  - `git-file` only (the common case): the value is derived from your committed files. That is allowed and **stated, never blocked**:
    the leg's card reads `liveEvidence: git-only (declared devices)`, the Reviewer records a `NON-BLOCKING WARNING (git-file-only)`
    naming each such switch, and the leg's summary names them. Since network-derivation 1.3.1 that warning is a line of its own,
    starting with the label, and the leg's report lists it (a label written mid-sentence is not read by the platform, so it is not a
    warning). The value leg's brief gives each Git-only switch a line saying no device-service call is made for it. Its limit is the Git-only limit above: an address configured on a
    switch by hand and never committed is not seen, so the value may already be in use on the running switch.
  - `git-file` + `device-read` on the same switch: the value rests on the running configuration (what the change will meet); the
    Git file is evidence, and the platform shows any Git-vs-device difference. The brief limits the narrow reads to that switch.
  - `live-read`: as for a change leg (read whole, evidence only, alone on its switch).
  - No block for the value leg: it reads through its service descriptor exactly as before and reads no Git file. Do not write a note
    in its place — leave the section out.
  - A value leg never holds files: nothing is kept for it, whatever its lines say.
- **Several network change legs can share ONE block** when they need the same lines (e.g. two legs each changing a different switch, each
  needing the other as evidence, both declared `git-file`). Two legs that need DIFFERENT lines for the same switch are not supported
  yet — use one block that serves both.
- Size: every declared `git-file` is kept and shown to the Author. Two to a few switches is nothing; for a large fabric where the
  change touches a few switches, list the evidence devices anyway.

### Kubernetes: a `## Config sources` block

```
Set CPU and memory requests and limits on the web Deployment, leaving every other field unchanged.

## Config sources
web: git-file — service github-service ; acme/infra-live/k8s/web/deployment.yaml
cluster: live-read — service https://example.com/k8s-readonly-descriptor.json
```
Leave out the `live-read` line for a Git-only run. Details: [KUBERNETES-SERVICE.md](KUBERNETES-SERVICE.md).

### Terraform: a `## Config sources` block

```
Add the tag owner = "data-platform" to the archive bucket, leaving every other tag unchanged.

## Config sources
archive-tf: git-file — service github-service ; acme/infra-live/terraform/archive.tf
prod-state: live-read — service https://example.com/terraform-readonly-descriptor.json
```
Leave out the `live-read` line for a Git-only run. One `git-file` line per `.tf` file; never a state, plan or variables file
(`*.tfstate*`, `*.tfplan`, `*.tfvars*`, `.terraform/`), and never a password or key file (`htpasswd`, `.key`, `.pem`, `.p12`,
`.pfx`, `.jks`, `.keystore`, an SSH identity file — a public `.pem` certificate included): the leg ends `needs-revision`,
reason `config-sources-unparseable`. State is evidence, never the kept file. Details:
[TERRAFORM-SERVICE.md](TERRAFORM-SERVICE.md).

### Observability: the self-provisioned stack

```
Self-provision the read-only MCP service from the descriptor below (register → use → delete); harvest read-only; tear down the
registration afterward. Objective: in the collector's as-deployed config, cap the OTLP gRPC receiver's maximum receive message size at
8 MiB, leaving every other setting unchanged.

Descriptor (verbatim):
<the service descriptor JSON>
```
The collector and ingress files the service returns as deployed are kept and edited by reference; Prometheus rules and dashboards are
written in full.

### Observability: a `## Config sources` block (optional, 1.12.0)

```
In the collector's config, cap the OTLP gRPC receiver's maximum receive message size at 8 MiB, leaving every other setting unchanged.

## Config sources
obs-otelcol: git-file — service github-service ; acme/infra-live/observability/otelcol/config.yaml
obs-otelcol: live-read — service https://example.com/observability-readonly-descriptor.json
obs-ingress.otlp-ingress.conf: service-held — service https://example.com/observability-readonly-descriptor.json
```
Leave out the `live-read` line for a Git-only file. A `live-read` line goes only under a `git-file` line of the same label. Never
declare a password or key file (`htpasswd`, `.key`, `.pem`, …): the leg ends `needs-revision`, reason
`config-sources-unparseable`. Details: "Observability: kept files from Git or from your service" above.

### A program (several pipelines that depend on each other)

```
Title:  Give each lab switch a new telemetry-exporter loopback on a free address — run 2 (protocol: pov-program)

Program intent: give each of the two lab switches (ceos1, ceos2) a new Loopback14 carrying a telemetry-exporter address from the
exporter pool 10.99.0.0/24 that no device already holds, advertised into BGP; one leg derives the free addresses, the other configures them.

Design artifacts for the Program Architect (fetch ONLY these two URLs):
- topology-as-code: https://…/topology.json
- requirements: https://…/requirements.md
```
The requirements file carries each network leg's `## Device sources` block; the Program Architect copies it into the interface contract
and every leg reads it from there. In a project that already holds a run, put a **run number** in the title and set the duplicate clearance
([TROUBLESHOOTING-A-RUN.md](TROUBLESHOOTING-A-RUN.md), "Launching again in the same project").

## Reading a pipeline's result

### What "approved" means — and what it does not

**Approved = reviewed, not applied.** A pipeline produces a change *package* (the configuration change, its validation steps, its rollback,
and how to apply it). `approved` means the package passed its Reviewer and every platform check. **Nothing has been applied** to any
device, cluster, account or file — every pipeline harvests read-only and writes nothing outside pAIchart. Applying is **your** step, done
with your own tooling and change process, after a human decides to release.

Two things no pipeline or agent ever does: **apply** a change, or **choose** a configuration source for you (you declare it — e.g. the
network `## Device sources` block). And none is asked to **approve** a gate: gates wait for a person ([GATES.md](GATES.md), "Who can
release a gate"). `needs-revision` means the package must not be applied as it
stands — read the reasons (the Reviewer's blocking items, or a *forced outcome* above).

### The Facts line on a leg's card

`agent.results` (and the task card) ends with a **Facts:** line — values the platform stamped, not agent opinions. Read it before the prose.

| Fact | What it tells you | Can it block? |
|---|---|---|
| `confidence` | the agent's own score | never a gate input |
| `reviewerVerdict: approved / rejected (N blocking)` | the Reviewer's terminal verdict, transcribed | it is the Reviewer's judgement |
| `chainedContext: N of M chain-capable (degraded D)` | how many predecessor outputs reached this agent (`degraded`/`notChained` = something did not) | a gap blocks a program release |
| `markerPresence: harvested / derived / consumed ✓/✗` | whether the machine-read value blocks were found | indirectly (the checks below need them) |
| `derivationContainment` + `containmentDisposition` | a derived value (e.g. an address picked from a pool) checked against its pool and against what is already allocated; disposition `benign` / `needs-node-c` (a program's Node C decides) / `blocking` | `blocking` blocks a program release |
| `upstreamContainment`, `upstreamDelegated`, `consumedValueCheck` | on a leg that USES another leg's value: was the upstream checked, and does the value used equal it | `NOT green` / a mismatch blocks |
| `rollbackContainment` + `rollbackDisposition` | each line the rollback restores was found in this leg's own harvest (or the rollback is `restore H<n>` of a kept file) | not a program-gate condition: it never blocks a release. On a leg whose stage has no Author it prints `not checked — no Author child found in this leg's stage, so no package was read`: whether that leg was meant to author a change is decided from its `containmentDisposition`, not this line (cards stamped before December 2026 print `blocking (hard-gap)` there — a wrong word that never held a release back); on a report run the card prints `not checked` instead |
| `dialectLint` | banned tokens / required stanzas from a supplied platform dialect | a violation is a reviewable fact |
| `contractPropagation`, `contractApplicability` | in a program: every child held the interface contract | a starved child is a finding |
| `editApplication`, `heldFiles` | kept files: how many edits applied, which files are held (see *Kept files*) | yes — via the held rule |
| `supersession`, `verdictFresh`, `verdictFreshness` | which run is authoritative after a re-run; whether the review saw the current inputs | a stale verdict is visible, not yet a gate |
| `reviewerWarnings` | labelled non-blocking warnings the Reviewer raised | never |
| `formCheck` | a package-form slip the platform corrected (e.g. a diff header count) | no — it records the correction |
| `errorCategory`, `truncation` | the run failed, or its output hit the length limit | a failed child is not approved |

`NOT checked (<reason>)` is a fact too — it says the check did not apply (no value block, no contract, program tier…), never "passed".
Some facts are stamped but not shown on the card (e.g. `quoteFidelity`, `validationToolCalls`, the network `gitDeviceComparison`); they
reach the Reviewer and the full `agent.results` output.
`quoteFidelity` checks that a quoted configuration matches what the tool returned. It reads a quote by its label: **verbatim** (every
omitted, added or changed line is a finding), **excerpt** (file sources: the same, except gaps marked `# [elided: …]`, whole
stanzas left out, or comments beside the excerpt), or **unlabelled** (free to narrow; only a changed line is a finding). It flags, never
blocks. Why it matters and what to do when it flags: `docs/READING-A-RUN.md` § "Facts about the package's own text".

### "Presence assertion" in a validation step

A validation step normally gives the exact command and its exact expected output. When the change creates something the device or
system has **never displayed before**, nobody can know its exact rendering in advance (spacing, ordering, defaults) — guessing it would
make a correct change "fail". So the package writes a **presence assertion** instead: the command, the **fields that decide it** (e.g.
"exactly one line containing `logging`, `host` and `192.0.2.50`"), the **volatile fields excluded** (timestamps, counters), and **why no
literal is given**. You check it by running the command and confirming those fields — no more, no less. A literal is still required for
anything already observed (e.g. a pre-change check, or the package's own config lines).

### Why a leg stopped before it started

| What you see | Means | Fix |
|---|---|---|
| a comment "duplicate …" + `metadata.duplicateHalt` | the same objective already ran (see *Re-running* below) | launch a new task with the clearance set ([TROUBLESHOOTING-A-RUN.md](TROUBLESHOOTING-A-RUN.md), "Launching again in the same project"); a stopped task is not started again |
| `metadata.cannotRun` (+ `executionStatus: FAILED`, `AGENT_STAMPED_CANNOT_RUN`) | the harness found the pipeline can never run as configured — e.g. no `## Device sources` block for a network device, a required upstream value missing | fix what it names, then create a fresh task |
| `NAMED_PROTOCOL_NOT_FOUND` / `PROTOCOL_ROW_NOT_ACTIVE` in the execution error | the `(protocol: …)` token in the title names no active protocol (typo, or a retired name) | use a current token (`HOWTO-use-pipeline-harness` lists them) |
| `INTERFACE_CONTRACT_MISSING` | a program leg that needs the plan's interface contract has none | launch the program again; never hand-copy a contract |
| a question in a comment, nothing else | the objective was ambiguous; the harness asked rather than guessed | answer by editing the task description, then start the task again |

These refusals happen **before any agent spends** on the work (the platform ones before any model call).

### Re-running a pipeline and the duplicate check

- **A completed pipeline cannot be re-run in place.** Create a **fresh** PIPELINE task with a run number in its title: a task with
  the same title in the same stage is not created again.
- **The duplicate check.** Before it starts, a pipeline looks for an earlier run with the same (or a near-identical) objective. A
  pipeline checks the stages of its phase; a program found a duplicate in **another phase of the same POV** — treat the check as
  **POV-wide**. A semantic subset ("add X" after "add X and Y") can match too.
- **To re-run on purpose,** set the clearance in the task's metadata BEFORE launching (MCP `task.update`, `parameters.metadata`):
  `duplicateAcknowledged: ["<prior stage id>", …]` — an **array** naming every earlier run's stage: for a pipeline its
  `Pipeline: …` stage (`metadata.pipelineStageId` of the earlier task), for a program its `Program: …` stage **and** each leg's
  `Pipeline: …` stage. A single id when several runs exist will halt again. Then
  launch; a program carries the list onto its legs. `project(action: 'pov.details', povId: …)` lists the stages.
- **Never on a halted program leg:** a leg the platform halted as a duplicate freezes its downstream work; re-run with a fresh task.
- The clearance is task metadata, never words in the description (descriptions are customer-visible).

### Secrets and redaction — what you will see

Device and service output often contains secrets (SNMP communities, password hashes, keys, tokens). pAIchart never needs them and
removes them before anything is saved:

- **What is redacted before saving** (every artifact, comment and kept file): values under credential keys (password, secret, key,
  token, community, pre-shared key, SNMPv3 auth/priv, TACACS/RADIUS keys, Junos `$9$`, IOS type-7 …), the login **username** on a line that
  carries its credential, credential-named fields and keys in structured results (e.g. an SNMP community used as a map key), and any
  later bare repeat of a value already redacted in the same run (echo redaction). [SECURITY.md](SECURITY.md) names the collector,
  nginx and htpasswd values the redactor takes and the ones it still does not.
- **What a redacted value looks like:** `<<REDACTED-SECRET>>` in saved output (a terraform harvest may show `<REDACTED-SECRET>`); inside
  a quoted config line an agent writes `<value>`. Both are placeholders, not values.
- **Never apply a line that contains a placeholder** — devices accept it as a literal (a community literally set to
  `<<REDACTED-SECRET>>`). Kept-file packages never anchor an edit on, or write, a redacted line; if a change needs a secret, the package
  references it (e.g. `${env:NAME}`) or states it as an operator step.
- **Limits, stated plainly:** redaction is an accident control, not a defence against deliberate exfiltration — a value that is short,
  split, spaced or encoded can pass. Your service should redact at the source too (the read-only service contract asks for it).

### Connecting your own services

Domain pipelines read your systems through a **read-only MCP service you govern** (your credentials, your scope). Two ways to give a
pipeline that service:

| How | When | What the run does |
|---|---|---|
| **Name a pre-registered service** (in Device sources, or the task) | your team registered it once in the hub | uses it **as-is**; never registers, updates or deletes it |
| **Give a descriptor URL** (or the descriptor inline) | a one-off, or no shared registration | registers it for the run from the descriptor alone, uses it read-only, **deletes its own registration** at the end (on every outcome) |

- **Which to choose.** Both forms are accepted on every line that names your read-only service.
  - **Prefer the descriptor URL** in a spec you will share or run again. The spec then carries everything the run needs, the run
    removes its own registration at the end, and in a program the platform fills in that leg's service descriptor from the line
    itself (it keeps a matching one, replaces a different one, and adds a missing one).
  - **Use a registered name** for a standing service whose descriptor you cannot publish, or whose registration a run must never
    touch. The platform then writes no descriptor for the leg, so the run depends on a service of exactly that name existing in
    the hub it runs on; a spec written this way does not work on another install until that service is registered there.
  - **Write one service the same way on every line.** The same service given once as a URL and once as a name counts as two
    services, and the platform then fills in no descriptor for that leg.
  - **Except: two or more observability legs in one program name a pre-registered service.** With a URL, each leg registers the
    service and deletes its own registration at its end, so the leg that finishes first removes the service under a leg still
    running. Name the service by its registered name on the lines, and give the spec's README one setup step: register the
    service once before launching (`registry(action:'register', descriptorUrl:'<url>')`). A spec with one observability leg
    keeps the descriptor URL.
  - This is about the lines that read your live system: `live-read`, `device-read`, and an observability `service-held` line,
    which names its service the same two ways. On a `git-file` line the service is the hub's Git file source, which the
    published examples name `github-service`.
- **A descriptor URL the platform keeps is not vetted when it is kept** (an observability leg whose block has only `git-file`
  lines keeps the planner's URL unchanged): it is checked where it is used, when the descriptor is fetched and when the service
  is called.
- **An agent can only change a registration its own run created** — never one a person registered, never another run's, and only rows
  owned by the user who launched the run. A pre-registered service is safe from teardown.
- **Descriptors must pass the hub's register check** (e.g. each tool description ≤ 500 characters) — check one before use with
  `scripts/check-descriptor.ts`; a failing descriptor stops the leg at its first step.
- **Sharing with colleagues:** the service's owner can grant a POV (`heldGrantPovIds`) so colleagues' pipelines in that POV can use it;
  private endpoints (inside your network) need the operator's allowlist. Full rules: [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md).

### Cost and time to expect

Measured on real runs (lab rigs), model prices of the day; a guide, not a quote.

| Run | Cost | Time |
|---|---|---|
| Standalone terraform leg | ≈ $1.88 mean (5 legs, range $1.78–2.08) | ≈ 7–10 min |
| Standalone kubernetes leg | ≈ $2.21 mean (6 legs, range $1.82–2.67) | ≈ 7–10 min |
| Standalone network leg | ≈ $2–3 (window estimates; not yet metered per leg) | ≈ 7–10 min |
| One-leg program (plan + gate + leg + producer + Node C) | ≈ $4.40–4.60 (k8s / terraform) | ≈ 20–40 min + your gate wait |

The change author runs on a larger model (Opus) than the other roles; a leg's cost is mostly that author plus the size of the
configuration it reads. Reliability target: ≥ 90% correct outcomes per domain, **0 false releases** — a correct refusal counts
as a correct outcome.

### Retries and re-runs inside a pipeline (what the platform does on its own)

- **By confidence, per child:** ≥ 70 accepted; **50–69 re-executed once** (never a reviewer — its score is a recorded fact); < 50
  escalated. A re-run is a fresh attempt on the same inputs; if it comes back worse, the platform keeps the better execution and names
  the other as superseded (`supersession` on the card).
- **Stale review:** if a re-run changed what a reviewer reviewed, the reviewer is re-run once on the new package (`verdictFresh: no`).
- **Hard bounds:** one re-execution per child per pipeline run, and no reviewer re-run without a stale verdict; a pipeline re-entered
  too many times ends `FAILED` with "Re-entry budget exhausted". Escalation still runs teardown (e.g. deleting a self-provisioned
  service registration) — it skips the approval, never the cleanup.
- These are automatic; a re-run **you** want is a fresh task (see *Re-running* above).

### What is kept, and for how long

| Data | Kept |
|---|---|
| Artifacts (`result.json`, `report.md`, …) per task | the 10 latest successful + 10 latest failed on completion, settling to **4 + 4** at the daily midnight-UTC sweep; older runs keep their completion comments |
| Kept files (held bytes) | while a stored reference uses them; unreferenced copies are removed by the nightly sweep after a one-day grace |
| Secrets | never stored — redacted before saving (see *Secrets and redaction*) |
| Demo POV data | deleted after 30 days (public `PRIVACY-DEMO.md`) |

Need an old run's evidence later? Copy what matters into your own records — pruning is by count, not by importance.

### Who reads which document

| Reader | Reads |
|---|---|
| **You (running or reviewing pipelines)** | this guide; `PROGRAMS.md` for programs |
| **Your AI client** (Claude Desktop, ChatGPT, Claude Code via MCP) | the `HOWTO-*` prompts (`list_prompts()`; e.g. `HOWTO-use-pipeline-harness`) — kept in step with this guide |
| **The pipeline's own agents** | their protocol and role guidance — never this guide |
| **Someone whose run has stopped** | [TROUBLESHOOTING-A-RUN.md](TROUBLESHOOTING-A-RUN.md) |
| **Someone setting up internal services** | [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md) |
| **Anyone checking our claims** | the [verification pack](../verification/README.md) |
