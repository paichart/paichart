# Known limitations

What pAIchart does not do, or does not check, that you can meet in an ordinary run. Each entry says what happens, when, what
to do instead, and where the full description is. A limit that is closed is removed from this page and named in the
[changelog](CHANGELOG.md).

Nothing here makes pAIchart apply anything. Every pipeline reads only, and every package waits for a person
([PIPELINES.md](PIPELINES.md), "What approved means — and what it does not"). These limits are about what a package can be
trusted to have checked before you apply it.

## Checks that depend on what you declare

<!-- Source: docs/PIPELINES.md "Which devices to list" (Known limitation box); docs/NETWORK-SERVICE.md "Device sources";
     docs/PROGRAMS.md §4; docs/CONNECTING-YOUR-SERVICES.md §1/§3. Accepted by the owner 2026-11-05 (register
     UNDECLARED-SCOPE-DEVICE-UPSTREAM, lab L-CS-N option C). Re-measured for network-provisioning 1.28.0 in lab Track C stage 1,
     2026-11-29: the standing case (NET-FWA3-EDGE) was approved 91, shipped under owner override OVR-G13
     (maintainers' record: Track C stage-1 lab result, §0 and §1). The live case: a self-host run 2026-11-01,
     caught by the program's integration review (register CONFIG-SOURCES DESIGN v2, G1-d). -->
### A network device you leave out of a leg is not checked

**What happens.** A network leg reads only the devices its `## Device sources` block lists. If the change works out a value
that must not clash with another device (a NAT pool, an address range, an AS number) and that device is not listed, the leg
never reads it, and its reviewer can approve a value that is already in use there.

**When.** Most often when the package explains the gap itself, for example: *"the second switch was not read; the
cross-device check belongs to the program's integration review."* The leg's reviewer accepts that explanation, even when the
platform names the device the leg did not declare. A real case: a change on an edge switch picked a NAT pool, the second switch
already used that pool and was not in the leg's block, and the leg's review approved it. In a program, the final integration
review is then the only check left (it caught that case). A single pipeline has no integration review at all. This is still
true in this release.

**What to do.** List every device the leg must **see**, not only the devices it changes. A device the leg only needs for
information can be declared `live-read` (read as evidence, never kept or edited) or `git-file`. Once it is listed, the leg reads
it and checks the value against it; if it cannot be read, the leg is refused instead of approved.

More: [PIPELINES.md](PIPELINES.md), "Which devices to list"; [NETWORK-SERVICE.md](NETWORK-SERVICE.md), "What you tell
pAIchart"; [WRITING-A-SPEC.md](WRITING-A-SPEC.md), question M2.

<!-- Source: docs/PIPELINES.md "Observability: kept files from Git or from your service" (Known limitation box);
     docs/OBSERVABILITY-SERVICE.md "The comparison"; docs/walkthroughs/OBSERVABILITY-LEG-WALKTHROUGH.md:247.
     Owner override OVR-L-CS-O-DENIED (lab L-CS-O, observability-config 1.12.0; SERIES-CUT-LEDGER 2026-11-24 entry,
     "KNOWN LIMITATION"): 4 of 6 approving in the apply-note list position, 15 of 15 refused elsewhere. Unchanged in 1.13.0
     (its only text changes are tool names, LAB-RESULT-STAGE1 §0). -->
### A false "matches what is deployed" in an observability package's apply notes can be approved

**What happens.** A package may say a Git file matches its deployed copy, or differs from it, only where the platform's own
comparison says so, and the reviewer refuses a statement that does not. In one place the reviewer misses it: a false *"the Git
file matches what is deployed"* written as an item of a list in the package's **apply notes**. Measured in our test lab, it was
approved in 4 of 6 samples there; the same statement anywhere else in the package was refused 15 of 15 times.

**What to do.** Before you apply an observability package, read its apply notes against the platform's comparison (the
`gitLiveDrift` fact on the leg, the same one the reviewer is shown). Any match or difference the comparison does not show is
wrong.

More: [PIPELINES.md](PIPELINES.md), "Observability: kept files from Git or from your service";
[OBSERVABILITY-SERVICE.md](OBSERVABILITY-SERVICE.md), "The comparison".

<!-- Source: docs/WRITING-A-SPEC.md Part 2, Tier 2, "Not yet established" paragraph. -->
### A choice you leave open may not be written in the package

**What happens.** Where your spec does not say which of several valid answers to take (which free address, which interface
number, how to recognise "the same as the existing ones"), the leg decides. That it always writes its decision in the package is
shown only for network legs, and only for those two kinds of choice.

**What to do.** State the choices you care about in the spec. For the rest, read the package at each gate for the choices you
left open.

More: [WRITING-A-SPEC.md](WRITING-A-SPEC.md), Part 2, Tier 2.

## What is not compared with your live systems

<!-- Source: docs/NETWORK-SERVICE.md "Git only"; docs/PIPELINES.md "Network: choosing each device's source" ("Git-only");
     docs/KUBERNETES-SERVICE.md "What you tell pAIchart" (Git-only: "no cluster is read, there is no drift check");
     docs/PROGRAMS.md §10 (value leg `liveEvidence: git-only (declared devices)`). -->
### A Git-only run sees only what is in Git

**What happens.** A device, cluster or stack declared with Git files only is never contacted. Everything the leg knows about
it comes from your files. Anything configured by hand on the live system and never committed is not seen, and a value checked
against Git is checked against Git only. The run says so on its result (`liveEvidence: git-only`; on Kubernetes, drift reads
*not checked — no live-read source*); it is never hidden.

**What to do.** This is the expected setup for most teams. Where hand-made changes are possible, also declare the live system
(`device-read` or `live-read` for network, `live-read` for Kubernetes), or confirm yourself that Git matches what is running
before you apply.

More: [NETWORK-SERVICE.md](NETWORK-SERVICE.md), "Git only"; [KUBERNETES-SERVICE.md](KUBERNETES-SERVICE.md), "The drift check".

<!-- Source: docs/TERRAFORM-SERVICE.md "Why there is no drift check", "What the platform checks before the review", "In short";
     docs/KUBERNETES-SERVICE.md "not checked" table, last row. Owner decision Tb = B2 (register / STEP4 record): the team's CI plan
     is the witness. -->
### Terraform: pAIchart computes no drift

**What happens.** pAIchart does not compare your `.tf` files with your state, and no agent is asked to. A Terraform package
never says "no drift found"; it says drift was not computed. The package ends with a **Plan witness**: what your CI plan should
show. The platform checks the witness against the edits, except for edits it cannot read (a `lifecycle`, `count` or `for_each`
setting, a `dynamic` block, a map written on one line); for those it says so, and the reviewer checks that part by eye.

**What to do.** Run your CI plan (Atlantis or your own pipeline) on the edits and compare it with the Plan witness before you
apply. Look hardest at any part the witness marks as not read by the platform.

More: [TERRAFORM-SERVICE.md](TERRAFORM-SERVICE.md), "Why there is no drift check" and "What the platform checks before the
review".

<!-- Source: docs/KUBERNETES-SERVICE.md "Why a file is 'not checked'" table (more than one live-read source; larger than the
     compare limit, over 256 KB; per-leg call limit, more than 20 files; source is not the rendered object — kustomization,
     Helm values); docs/PIPELINES.md "Kubernetes (GitOps)" (one cluster per leg; replicas under an autoscaler). -->
### Kubernetes: some files are not compared with the cluster

**What happens.** The drift check compares the declared fields of each kept file with the cluster. It reports *not checked*,
with the reason, for:
- a leg that declares two clusters (two `live-read` lines): no file in it is compared;
- a kustomization, a Helm values file, or another file that is not the rendered object;
- a file over 256 KB, or files beyond the 20th in one leg.

A `replicas` count you declare for a workload an autoscaler scales is reported as a difference on every run.

**What to do.** Give each cluster its own leg; split large files and large legs; check rendered output (Helm, kustomize)
yourself, for example with `kubectl diff`; do not declare `replicas` where an autoscaler owns it.

More: [KUBERNETES-SERVICE.md](KUBERNETES-SERVICE.md), "The drift check"; [PIPELINES.md](PIPELINES.md), "Kubernetes (GitOps):
kept files from your config repo".

<!-- Source: docs/OBSERVABILITY-SERVICE.md "The comparison" ("Lines that are only in the served copy are removed when you apply
     the Git file; the design says so and leaves keeping them to you"). -->
### Observability: lines only in the deployed copy are removed when you apply the Git file

**What happens.** When a leg keeps a config file from Git and also reads the deployed copy, the platform shows the lines that
differ. Lines that exist only in the deployed copy are removed when you apply the Git file. The package says so and leaves
keeping them to you.

**What to do.** Read the differing lines before you apply. Commit to Git anything in the deployed copy you want to keep.

More: [OBSERVABILITY-SERVICE.md](OBSERVABILITY-SERVICE.md), "The comparison".

## Git and kept files

<!-- Source: docs/CONNECTING-YOUR-SERVICES.md §5 "Known limits" (first bullet). -->
### GitHub only

Kept files are read from GitHub. GitLab, Bitbucket Server and Azure DevOps are not yet a kept-file source; GitHub Enterprise
Server is expected to work. More: [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md), "Known limits".

<!-- Source: docs/SELF-HOST-KEPT-FILES.md "Reading kept files from Git" (one repository via GIT_FILE_SOURCE_PIN; always the
     `main` branch; a commit or tag cannot be named; more than one repo = a separate read-only service);
     docs/TROUBLESHOOTING-A-RUN.md "A task failed" (spec URLs that name a commit SHA are refused; use `main`). -->
### One repository, the `main` branch only

**What happens.** Agents read through the Git file source from one repository only, the one your install is pinned to
(`GIT_FILE_SOURCE_PIN`), and always from its `main` branch. A commit or a tag cannot be named. A spec URL that names a commit
instead of `main` is refused at the plan step.

**What to do.** Keep the configuration your pipelines read on `main` of the pinned repository, and protect that branch. Write
spec URLs with `main`. For a second repository, register a separate read-only service for it.

More: [SELF-HOST-KEPT-FILES.md](SELF-HOST-KEPT-FILES.md), "Reading kept files from Git";
[TROUBLESHOOTING-A-RUN.md](TROUBLESHOOTING-A-RUN.md), "A task failed".

<!-- Source: docs/CONNECTING-YOUR-SERVICES.md §5 "Known limits" (third bullet). -->
### A program's spec must be at a public URL

The two input files of a program (`requirements.md` and `topology.json`) are read from public URLs today. Private specs are not
supported yet. More: [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md), "Known limits".

<!-- Source: docs/CONNECTING-YOUR-SERVICES.md §2 ("the platform keeps (holds) its files only for the owner — unless you grant a
     POV"; self-host HELD_ELIGIBILITY_INSTALL_WIDE); docs/PIPELINES.md "Limits worth knowing" (a file not kept is written and
     reviewed in full). Code: lib/mcp/server/config/held-eligibility.js eligibilityOf (own | granted | install | platform |
     foreign; 'foreign' holds nothing). -->
### Files are kept only for the service's owner

**What happens.** The platform keeps a service's files (and changes them only by edits) when the run is launched by the person
who registered that service. A colleague's pipeline can read a service you share, but its files are not kept: that run's
package is written in full and reviewed in full.

**What to do.** On a hosted account, grant the project to the service (`heldGrantPovIds`). On a self-hosted install, your
operator can set `HELD_ELIGIBILITY_INSTALL_WIDE=true` so every user counts as the owner for this purpose.

More: [CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md), "Let your colleagues' pipelines use a shared service".

<!-- Source: docs/PIPELINES.md "Limits worth knowing" (first two bullets). -->
### A file the platform cannot keep is written and reviewed in full

A file that is too large, holds a credential the platform cannot keep redacted, or came from no declared file source (pasted
into the task, for example) is not kept. Its package is written in full and reviewed in full, as before kept files existed; the
leg's card says which. More: [PIPELINES.md](PIPELINES.md), "Limits worth knowing".

<!-- Source: docs/CONNECTING-YOUR-SERVICES.md §5 "Known limits" (second bullet). -->
### A service description cannot be refreshed in place

When a service's descriptor changes, delete the service and register it again. More:
[CONNECTING-YOUR-SERVICES.md](CONNECTING-YOUR-SERVICES.md), "Known limits".

## Network

<!-- Source: docs/PIPELINES.md "Network: kept device configurations", last bullet ("Proven on one platform family (Arista EOS);
     other vendors are designed for but not yet live-proven"). -->
### Proven on Arista EOS only

Network pipelines have been run against live devices of one platform family, Arista EOS. Other vendors are designed for but not
yet proven on live devices. Read the first packages for another vendor with extra care, and state each device's platform and
software version in the spec. More: [NETWORK-SERVICE.md](NETWORK-SERVICE.md), "Other vendors".

### FortiOS redaction has not met a real configuration

From redactor version `paichart.r10/14` the platform redacts Fortinet FortiOS secrets: any `set … ENC …` value, a plain value under a
password, secret or key setting, and an SNMP community's name. This was tested on made-up configurations and on Fortinet's own
published list of secret settings, not on a real backup. Not covered: a secret inside a webhook address or an HTTP header value, and a
plain `set key` value made only of letters. **What to do.** Remove or replace the secrets in the copy in Git before a run reads it, and
do not declare a live read of a FortiOS device yet.

<!-- Source: docs/PIPELINES.md "Which devices to list" (several network change legs can share one block; different lines for the
     same switch are not supported yet); docs/PROGRAMS.md §4. -->
### Two legs cannot declare the same switch differently

Several network change legs of a program can share one `## Device sources` block. Two legs that need **different** lines for the
same switch are not supported yet. Use one block that serves both. More: [PIPELINES.md](PIPELINES.md), "Which devices to list";
[PROGRAMS.md](PROGRAMS.md), "The interface contract".

## Counting in the hub

### Only services an admin opts in can be counted by the hub

The hub's counting step (`aggregate` on a service call) works only on a service whose registry row carries
`configuration.aggregate: true`, which only an admin or the platform seed can set, and the seed opts in only platform-owned
services. A service you register yourself is refused (`AGGREGATE_NOT_SUPPORTED`, `not-opted-in`), so a report over it relies on
agents naming items rather than counting them. The step is on at paichart.app; on a self-hosted install it is off until the
hub switch (`HUB_AGGREGATE_ENABLED=true`) is set.

### A number in a report that names no field is not checked automatically

After a report run, the platform checks each number that names the returned field it came from, and lists the numbers that name none
(for the operator; [HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md)). A number that names no field can only be listed, not
confirmed or refused, and a comparison or trend with no single number is not checked at all. Report instructions forbid agents to form
such numbers, so the list shows where a slip would be.

## Services that run code or free-form queries

### An agent's own code is not refused

When a service runs code or query text (a code-mode tool, SQL, SPL/KQL, PromQL), pAIchart does not stop an agent sending code of its
own instead of, or as well as, the reviewed code in its brief. The brief's "one call" instruction is followed in practice, but it is
an instruction, not a rule. Nor is there a stored record of which approved query produced a report's numbers: check the code in the
run's `result.json` by hand. Use a read-only, scoped credential — it is the control that limits what any query can do. See
[CODE-RUNNING-SERVICES.md](CODE-RUNNING-SERVICES.md).

## Running pipelines and programs

<!-- Source: maintainer canary verification 2026-12-06 (the program report misstated validation, live state and a gate; re-applying the
     old file left an added Kubernetes object in place). -->
### The program report is a summary: apply from the leg's change package

**What happens.** A program's report (the program task's `report.md`) is written by an agent from the legs' reports. It is a
readable summary, and it can misstate them: in one run it called the validation commands "performed" when none had been run, said
live pods had been checked on a run that read only Git, and asked the reader to submit an approval gate that had already been
released. The leg's own change package was correct, byte for byte and on a live cluster.

Since 2026-12-07 the report opens with a section the platform writes from stored records, "How to understand and apply this
change": the leg reports to read, the Author task whose package is the change, the apply and undo steps per leg (for Kubernetes,
including deleting an object the change added) and who released each gate. Start there. The summary below its divider is still
written by an agent, so the advice below still applies to it.

**What to do.**
- Apply from the **leg's** change package (the leg's `report.md`: its edit block and its validation commands), not from the program
  report.
- Run the validation commands yourself; a package lists them, it does not run them.
- Treat what the program report says about validation, live state or approvals as unverified until you check it against the leg's
  report and the platform's facts (`npm run report:gate` at each gate).
- To undo a change that **added** a Kubernetes object, re-applying the old file is not enough unless your sync prunes: delete the
  object (`kubectl delete <kind> <name> -n <namespace>`). The package's rollback note says so, but may not give the command.

More: [READING-A-RUN.md](READING-A-RUN.md).

<!-- Source: docs/PROGRAMS.md §9 ("Once a leg of a program has been refused, programReleasable: true cannot be reached in that
     program"), §7; docs/WRITING-A-SPEC.md C3 ("a program cannot be re-run in place"); docs/PIPELINES.md "Re-running a pipeline
     and the duplicate check" ("A completed pipeline cannot be re-run in place").
     Failed-last-step case: SERIES-CUT-LEDGER 2026-11-29T00:59:13.058Z (SYN-1 platform arm, program legs only, standalone
     untouched); live control PASS 2026-11-29 (planted failed task with no dependent; root escalated, programReleasable false)
     and D2-2 Arm A 2026-11-29. Re-running the failed task afterwards is NOT described here: no run has tested it. -->
### A program cannot be made releasable in place

**What happens.** Once a leg of a program is refused, the program cannot reach `programReleasable: true`, even after you fix the
cause and re-run the leg: the record of the refusal stays. A completed single pipeline cannot be re-run in place either.

A related case: when a leg's last open step fails (for example a provider error on the leg's reviewer), the platform ends that
leg as failed, marks the steps that depend on it, and the program reports not releasable instead of waiting for you.

**What to do.** Fix the cause (usually the spec) and launch a **new** run, with a run number in its title.

More: [PROGRAMS.md](PROGRAMS.md), "Retries, and running a leg again"; [PIPELINES.md](PIPELINES.md), "Re-running a pipeline and
the duplicate check".

<!-- Source: docs/PROGRAMS.md §8 ("At most eight pipelines per program") and "How big a program can be" (five or six devices per
     leg). -->
### At most eight pipelines in a program

A program holds at most eight pipelines, and each leg should stay at about five or six devices. A change across 20 devices is a
program of four or five legs. More: [PROGRAMS.md](PROGRAMS.md), "How big a program can be".

<!-- Source: docs/PIPELINES.md "Limits worth knowing" ("Run one pipeline at a time per cluster or Terraform descriptor"). -->
### One pipeline at a time per cluster or Terraform service

Runs that use the same Kubernetes or Terraform service share one registration of it, and the first run to finish removes it from
under the others. Run one pipeline at a time per cluster or Terraform service. More: [PIPELINES.md](PIPELINES.md), "Limits worth
knowing".

## Secrets

<!-- Source: docs/SECURITY.md "What a file comparison can quote" ("It cannot recognise a secret kept under a name that does not
     look like one: a line such as `region_code: s3cr3t` is shown as written and is stored with the run"). -->
### A secret under an ordinary-looking name is not recognised

When a file comparison shows the lines that differ between a Git file and its deployed copy, the platform first redacts the
secret shapes it knows and withholds lines that look like credentials. A secret kept under a name that does not look like one (for example `region_code: s3cr3t`) is shown as written
and stored with the run. Keep secrets out of configuration files: reference them (an environment variable, a secret store).
More: [SECURITY.md](SECURITY.md), "What a file comparison can quote".
