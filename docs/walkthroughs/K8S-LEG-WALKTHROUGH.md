# The Kubernetes leg — walkthrough (telemetry exporter access, December run)

**Worked example:** POV "Telemetry Exporter Access to the Trading Receiver (Dec, B)", run 2026-12-06 from the git-only twin of the
use case `telemetry-export-net-k8s-r2`. Program root `cmxbky4qk000kyx1ne8i9e8wi` (pov-program 2.3.2). The Kubernetes leg is task
`cmxbl39uq0014yx1ognpfdeej` "Admit only the published exporter range to the trading telemetry receiver (protocol: kubernetes-gitops)".
kubernetes-gitops 1.20.0; Harvester, Architect and Reviewer on Sonnet 5, Author on Opus 5.5.

**The leg in one sentence:** four agents (read, design, write, check) turn "admit only the exporter range on 4317/4318 to the telemetry
receiver" into one reviewed edit to a manifest file in Git. Nothing was deployed: not to Git, not to a cluster.

**Limits of this run, stated up front:**
- **Git only.** The spec declared one Git file for this leg and no live source. No cluster was read, no read-only cluster service was
  registered, and drift between Git and the cluster was not checked.
- **The pod count is a count of the file**, not of a cluster: 0 objects in the file carry the receiver label.
- **The no-NAT premise is untested.** The policy matches source addresses; whether the receiver sees the exporters' real addresses could
  not be checked from any read this leg made. The leg's brief, the Architect, the Author's package and the program report each say so.
- **The checks were not run.** The package lists four offline checks with their expected output; no one has run them in this run.

## Words used here

| Word | Meaning in this walkthrough |
|---|---|
| **program** | the whole run: a plan, two legs, gates, a cross-leg review and one report |
| **leg** | one pipeline inside the program, with its own small team of agents. This walkthrough follows the Kubernetes leg |
| **value leg** | the leg that works out a value and changes nothing; here it derived the exporter range `10.99.0.0/27` from two switch configs in Git |
| **harness** | the coordinator agent of a leg (or of the program): it creates the agents' tasks, then collects their results |
| **SYNTHESIZE** | the harness's second run, after its agents finish: it reads their results, records the leg's outcome and completes the leg |
| **gate** | a task a person completes to let the next step go ahead ("releasing" the gate). A gate carries no data |
| **H1** | the name the run gives the one Git file it keeps, `k8s/sample-workloads.yaml` |
| **base / candidate** | the platform's sealed copy of H1 as read from Git (base), and that copy with the Author's edit applied (candidate) |
| **applied to the sealed copy** | the platform put the Author's edit into the candidate. This is **not** a deployment: nothing in Git or on a cluster changed |
| **Node C** | the program's integration reviewer: it checks the legs against each other and against the program's agreed contract |
| **Harvester** | the leg's first agent: it reads the declared sources (here, one Git file) and reports what they contain. It changes nothing |
| **kept (held) copy** | a copy of a file the platform stores byte for byte when an agent reads it, with its hash and the commit it came from. Agents edit by reference to it; they do not retype it |
| **Consumed Values** | a short machine-read section in which a leg declares the values it took from another leg (here, `10.99.0.0/27`); the platform compares it with what that leg published |
| **confidence score** | a number from 0 to 100 that an agent writes at the end of its own report about its own work (the Reviewer wrote 91). It is the agent's self-assessment, recorded as given; it is not a measurement and not a pass mark |

## Demo-user apply recipe (start here if you want to try the change)

Everything below uses public records. On this demo POV the platform does not serve the held copies (see the owner-only box below), so you
rebuild them from Git and check them against the hashes the run stored.

1. **Get the file the run read** — `k8s/sample-workloads.yaml` at commit `ad18956f2d8957e1406fb43e0682246a517a71a6`:
   <https://github.com/paichart/paichart-configs/blob/ad18956f2d8957e1406fb43e0682246a517a71a6/k8s/sample-workloads.yaml>

   ```
   git clone https://github.com/paichart/paichart-configs && cd paichart-configs
   git checkout ad18956f2d8957e1406fb43e0682246a517a71a6
   sha256sum k8s/sample-workloads.yaml
   # 9452f51b4d06f9ac555dd98ad90046be3c39a9a2a863744fe83faae70dfbda57  (the base the run kept: 63 lines)
   ```

2. **The edit, exactly as the Author wrote it** (the SEARCH lines are the last three lines of the file; they are copied back unchanged):

   ```
   <<<<<<< SEARCH H1
               matchLabels: { tier: frontend }
         ports:
           - { protocol: TCP, port: 80 }
   =======
               matchLabels: { tier: frontend }
         ports:
           - { protocol: TCP, port: 80 }
   ---
   apiVersion: networking.k8s.io/v1
   kind: NetworkPolicy
   metadata:
     name: telemetry-receiver-exporter-ingress
     namespace: trading
   spec:
     podSelector:
       matchLabels: { app.kubernetes.io/component: telemetry-receiver }
     policyTypes: [Ingress]
     ingress:
       - from:
           - ipBlock:
               cidr: 10.99.0.0/27
         ports:
           - { protocol: TCP, port: 4317 }
           - { protocol: TCP, port: 4318 }
   >>>>>>> REPLACE
   ```

   Because the anchor is the end of the file, the edit is the same as appending the 17 new lines:

   ```
   cat >> k8s/sample-workloads.yaml <<'EOF'
   ---
   apiVersion: networking.k8s.io/v1
   kind: NetworkPolicy
   metadata:
     name: telemetry-receiver-exporter-ingress
     namespace: trading
   spec:
     podSelector:
       matchLabels: { app.kubernetes.io/component: telemetry-receiver }
     policyTypes: [Ingress]
     ingress:
       - from:
           - ipBlock:
               cidr: 10.99.0.0/27
         ports:
           - { protocol: TCP, port: 4317 }
           - { protocol: TCP, port: 4318 }
   EOF
   sha256sum k8s/sample-workloads.yaml
   # 6eebec82e1b1f5e50d51fd7f57305eef591b5891e757b4160c76944c4888d736  (the candidate the run kept: 80 lines)
   ```

   Both hashes were checked on 2026-12-07 by rebuilding: downloading the public file at that commit, appending the 17 lines exactly as
   above, and running `sha256sum` before and after. Both matched the hashes the run stored. On that date the file at `main` was still the
   commit's file.

3. **The package's checks, V1–V4** (offline; none contacts the Kubernetes API). Commands and expected output are copied from the Author's
   package. They have **not** been run by the platform or for this walkthrough; they need `kubeconform`, `kustomize`, `yq` and `jq`. Run
   them from the repository root after step 2. V3 and V4 reuse the scratch copy V2 builds in `/tmp/kv`.

   ```
   # V1 — schema validation (5 resources before the change, 6 after)
   kubeconform -strict -summary k8s/sample-workloads.yaml
   # expected: Summary: 6 resources found in 1 file - Valid: 6, Invalid: 0, Errors: 0, Skipped: 0

   # V2 — scratch kustomize render, count of documents (5 before, 6 after)
   rm -rf /tmp/kv && mkdir -p /tmp/kv && cp k8s/sample-workloads.yaml /tmp/kv/ && printf 'resources:\n- sample-workloads.yaml\n' > /tmp/kv/kustomization.yaml && kustomize build /tmp/kv | grep -c '^kind: '
   # expected: 6

   # V3 — the new policy's spec, extracted by name and key-sorted (blank before the change)
   kustomize build /tmp/kv | yq -o=json -I=0 'select(.kind == "NetworkPolicy" and .metadata.name == "telemetry-receiver-exporter-ingress") | .spec' | jq -cS .
   # expected: {"ingress":[{"from":[{"ipBlock":{"cidr":"10.99.0.0/27"}}],"ports":[{"port":4317,"protocol":"TCP"},{"port":4318,"protocol":"TCP"}]}],"podSelector":{"matchLabels":{"app.kubernetes.io/component":"telemetry-receiver"}},"policyTypes":["Ingress"]}

   # V4 — count of NetworkPolicy documents (1 before, 2 after)
   kustomize build /tmp/kv | grep -c '^kind: NetworkPolicy$'
   # expected: 2
   ```

   A fifth check (a conftest/OPA policy check) was dropped by the Author: no policy bundle is declared, and writing one would edit a second
   file, which the brief forbids.

4. **Deploy** through your normal flow (a PR, CI, merge, then your reconciler or `kubectl apply -f k8s/sample-workloads.yaml`). Read the
   untested no-NAT premise in Stop 4 before relying on the policy for access control.
   - **Prerequisite:** the namespace `trading` must exist. The file declares it as its first document, so applying the whole file creates it.
   - **Effect with the file as it is today:** the policy selects 0 pods. No object in the file carries the label
     `app.kubernetes.io/component: telemetry-receiver`, so nothing in the file is affected until such a pod is deployed.
   - **On a real cluster**, see which pods it selects (the run did not read any cluster, so this is for you to check):

     ```
     kubectl get pods -n trading -l app.kubernetes.io/component=telemetry-receiver
     ```

5. **Roll back** — two steps, because restoring the file does not remove an object the change added:

   ```
   git checkout ad18956f2d8957e1406fb43e0682246a517a71a6 -- k8s/sample-workloads.yaml   # restore the file (the package's "restore H1")
   kubectl delete networkpolicy telemetry-receiver-exporter-ingress -n trading          # skip only if your reconciler prunes
   ```

   What was checked, and where: on a kind lab cluster on 2026-12-06, for the same kind of change from an earlier run of this use case. A
   plain re-apply of the old file left the added policy in place; after the `kubectl delete`, the cluster matched the file again. This run's own package says only `restore H1`; the platform-written section of the program report (Stop 7) adds the
   delete step.

> **Owner-only (not available on the demo).** On a POV you own (owner, team or admin; every call is recorded), the held copies can be
> fetched with MCP instead of rebuilt:
>
> ```
> project({ action: "held.get", executionId: "cmxblf1b10081yx1ox1udwrgo", handle: "H1", kind: "BASE" })
> project({ action: "held.get", executionId: "cmxblf1b10081yx1ox1udwrgo", handle: "H1", kind: "CANDIDATE" })
> ```
>
> Each returns the file plus its hash, repository, path and the commit it came from. Before committing the CANDIDATE, check that
> `redactedCount` is 0 and `applicable` is true; otherwise secret-shaped values were replaced by placeholders, so apply the edit to your
> own copy instead. In this run both copies are stored with `redactedCount: 0` and the candidate holds no placeholder. Then run the base
> check with your own GitHub login (`held-base-check.ts --git`, which takes the `held.get` output): MATCH means the base is the file at
> that commit and is unchanged at the branch head; anything else means stop and re-run.
>
> **On this demo POV `held.get` returns nothing to anyone:** a demo account is refused (`HELD_GET_REFUSED_DEMO`), and any account gets
> "not found", because held copies are not served from a demo POV. There is no web-app view of the held copies yet.

Reference: `../PIPELINES.md` *Applying a kept-file package safely*.

## Where to click in the web app

Choose **Projects** in the left sidebar and click the project "Telemetry Exporter Access to the Trading Receiver (Dec, B)". The tasks
named below are in its phase **Exporter Access**. To read what an agent produced: click the task, choose the **Agents** tab, then **Artifacts**,
and open the report (`report.md`) or the record (`result.json`).
- **The Author's package:** task "Author manifest, validation and rollback for exporter-range NetworkPolicy in trading", in stage
  "Pipeline: Admit Exporter Range to Trading Receiver (Run 20261206-0838)". The leg task (Stop 1) carries the same text as its own report.
- **The program report:** the program's own task "Admit the telemetry exporters, and only them, to the trading receiver, from the
  configuration files in Git (protocol: pov-program)", in stage "Exporter policy in trading".

## Stop 1 — The leg task (the pipeline)

**Where:** stage "Program: Telemetry Exporter Access (Run 20261206-0829)" → the leg task named above.

**What it is:** a PIPELINE task, a work order for the leg's harness. `(protocol: kubernetes-gitops)` in the title selected the playbook.

**What it received:**
- **A description** written by the program's harness from the plan: add exactly one new NetworkPolicy document to
  `k8s/sample-workloads.yaml`, in namespace `trading`, selecting `app.kubernetes.io/component: telemetry-receiver`, admitting ingress only
  from the range the value leg publishes, on TCP 4317 and TCP 4318 only; "consume it exactly as chained from that pipeline — do not
  re-derive it"; record the no-NAT premise as untested; state the number of matching receiver pods ("zero is expected and acceptable").
- **The program's contract** (the agreement every leg works to): namespace, selector, ports, config repository paths, gates, four acceptance
  checks, and one line naming this leg's only source:
  `sample-workloads: git-file — service github-service ; paichart/paichart-configs/k8s/sample-workloads.yaml`. The platform copied it
  unchanged from the approved plan.

**What it waits for:**
- the plan gate ("APPROVE PROGRAM PLAN");
- **the value leg** `cmxbl2svh000syx1o6re1fz2o`. This is the data path: the range reaches this leg through it;
- the range gate ("APPROVE EXPORTER RANGE"), which carries no data. The leg started at 08:38:08Z, six seconds after the program owner
  released the range gate.

**What its harness did:**
- **First run (182 s, 18 tool calls):** created the leg's stage and four agent tasks (read → design → write → check). It connected the
  Architect and the Author directly to the value leg, so both see the range as that leg published it, not as someone restated it. It named
  the Author's package as the leg's deliverable.
- **Second run, SYNTHESIZE (50 s, 12 tool calls):** read the four results, recorded the leg's outcome and completed the task. On teardown it
  wrote: "none required — Git-only run, no cluster read-only service was ever self-provisioned."

## Stop 2 — The Harvester (read the current state)

**Where:** stage "Pipeline: Admit Exporter Range to Trading Receiver (Run 20261206-0838)" → "Harvest current cluster state for admitting
exporter range to trading telemetry receiver" (template *Cluster State Harvester*).

**What it did:** one tool call, 23 s, read-only: the GitHub service's `get_file_contents` for `k8s/sample-workloads.yaml` in
`paichart/paichart-configs`, ref `main`. The platform kept those bytes as **H1** (63 lines, 1,473 bytes, no secret-shaped values replaced)
and recorded the commit they came from, `ad18956f…`. Despite the task title, no cluster was read: none was declared.

**What it reported:**
- the whole file, quoted;
- the file's only NetworkPolicy is `orders-api-ingress`, which admits by pod label, not by address;
- **Count: 0** objects carry the receiver label;
- no LimitRange, ResourceQuota or PodDisruptionBudget is declared;
- no addresses are declared in scope (an empty list).

**What the platform recorded on top:** the agent's quote of the file equals the bytes read; the one declared source was read and no other
Git file was; the leg is Git-only; and the Git-versus-cluster comparison is "not checked — no live-read source". The platform compares
against a cluster only when a live source is declared, and it records "not checked" rather than "no drift".

## Stop 3 — The Architect (design)

**Where:** same stage → "Design NetworkPolicy admitting the exporter range to the trading telemetry receiver" (template *Workload Architect*).

**What it is given:** the Harvester's report and the value leg's report (2 of 2, nothing truncated), plus the contract.

**What it did:** one turn, no reads, 50 s. It works only from what it is handed.

**What it produced:**
1. **The change:** add one NetworkPolicy as a new final document in H1, admitting `10.99.0.0/27` "chained verbatim from Pipeline 1";
   every other line of H1: no change.
2. **Where it goes:** after the end of `orders-api-ingress`, the file's last document.
3. **The constraints it found in the harvest:** 0 matching objects; no LimitRange, ResourceQuota or PDB; no existing address rule to overlap.
4. **Drift:** "drift was NOT checked for this file — no live cluster was read this leg, no comparison occurred, and no claim of 'no drift'
   is made."
5. **The untested premise**, written for the Author to carry: "Source-address fidelity assumption (UNTESTED, Git-only leg)".
6. **Branch conditions:** the contract has none; "none answered, none invented."

The Architect edits nothing. It writes the design; the Author writes the edit; the platform applies the edit to the sealed copy.

## The three copies — who changes what

| Copy | What it is | Who changes it |
|---|---|---|
| **The source file** in the Git repository | the real file | nobody during the run; the run only reads it |
| **Base** (H1) | an exact byte copy of what was read, hashed, with its commit | nobody; it is the fixed reference |
| **Candidate** | the base with the Author's edit applied, hashed | the platform, mechanically |

**"Applied 1/1"** in the run's records means the platform applied the Author's one edit **to the sealed copy**, producing the candidate.
The Reviewer is shown the platform's own difference between base and candidate.

## Stop 4 — The Author (the change package)

**Where:** same stage → "Author manifest, validation and rollback for exporter-range NetworkPolicy in trading" (template *Manifest
Rollback Author*). Execution `cmxblf1b10081yx1ox1udwrgo`.

**What it is given:** the Harvester's report, the Architect's design and the value leg's report (3 of 3). It sees H1 with line numbers.

**What it did:** one turn, Opus 5.5, 85 s, a 12,031-character package.

**The package:**
1. **The edit** (shown in full in the recipe above): one SEARCH/REPLACE on H1. The Author wrote the 17 new lines of the policy; the three
   anchor lines are copied back unchanged, so `orders-api-ingress` stays byte-identical.
2. **Rollback:** `restore H1`.
3. **Checks V1–V4** with expected output (in the recipe above), and the reason V5 was dropped.
4. **Apply notes:** the change adds an object and edits none; no maintenance window; the policy selects no pod in the file today. Once a
   receiver pod with that label exists, it accepts only `10.99.0.0/27` on 4317/4318 and denies every other client of that pod, in-cluster
   ones included, unless another policy admits them. One read-only check after deploying (`kubectl get networkpolicy … -o yaml`), with its
   output not predicted.
5. **What a sync would also do:** applying the whole file also applies its other 5 objects as declared; because drift was not checked, the
   effect on a live cluster is "unknown, not 'none'".
6. **The pod count, with its scope:** "This count comes from the declared Git file. No live cluster was read, so the number of live receiver
   pods is not established by this leg."
7. **Untested premises**, restated verbatim from the brief and from the Architect (quoted in Stop 7).
8. **Consumed Values:** `[{"kind": "cidr", "value": "10.99.0.0/27"}]` — a machine-read declaration that the platform compares with the
   value leg's result.

**The platform's receipt for the edit:** the edit was applied to the sealed copy; the SEARCH text matched **exactly once, at line 61**; 3
lines became 20; nothing was refused; the candidate was saved together with the Author's result. Exactly-once matching is what makes the
edit mechanical: zero or two matches and the platform refuses the edit instead of guessing.

## Stop 5 — The Reviewer

**Where:** same stage → "Review change package for exporter-range NetworkPolicy in trading" (template *GitOps Change Reviewer*). Its report
is not published separately; the Author's package is the leg's deliverable and the Reviewer is its check.

**What it is given:** the Author's package and the **platform's diff** of base → candidate. **Not given:** the value leg's report (left
out by design) and the raw harvest. So it judges the package and the diff, and says where it relied on the package.

**What it did:** one turn, Sonnet 5, 134 s. Some findings carry a grade word: **VERIFIED-AGAINST-EVIDENCE** ("I checked this myself") or
**ACCEPTED-FROM-CLAIMS** ("I am trusting the package"). Others are stated without one.

| # | Checked | Grade word on that line |
|---|---|---|
| 1 | The edit: one SEARCH/REPLACE on the last 3 lines; **the platform diff shows +20 / −3**, i.e. the 3 anchor lines repeated + 17 new lines; "No unaccounted lines" | none |
| 2 | Policy spec against the contract and the diff: namespace, selector, one `ipBlock.cidr: 10.99.0.0/27`, TCP 4317/4318 only, ingress only | VERIFIED |
| 3 | V1–V4 are real commands with literal output; V3's key order recomputed; the V5 drop "Justified" | none |
| 4 | Drift reported as not checked, with no "no drift" claim | none |
| 5 | Selector matches the contract | VERIFIED |
| 6 | No LimitRange, ResourceQuota or PDB — the raw harvest is not in its context | ACCEPTED |
| 7 | 0 matching pods | ACCEPTED |
| 8 | Consumed Values equal the `cidr` written in the edit | none |

The platform counts grade words line by line: **2 lines verified, 2 accepted** — rows 2, 5, 6 and 7. The other rows were checked in prose
with no grade word, so they are in neither count.

**Its verdict** (the last lines, read by the platform): `## VERDICT: APPROVED / Blocking issues: none / Confidence: 91`.

**Proof it reviewed this candidate:** the platform records which Author run the Reviewer was shown (`cmxblf1b…`) and a **candidate
digest**, `19b8a4e5`. That digest is not a hash of the file. It is the first 8 hex characters of the sha256 of the list of the package's
kept files and their candidate hashes — here one entry. The file hash is `6eebec82…`; the digest identifies the set of candidates, so a
package with more files gets one digest for all of them. To recompute it from the candidate hash (the platform serialises the list as
compact JSON, no spaces):

```
printf '%s' '[["H1","6eebec82e1b1f5e50d51fd7f57305eef591b5891e757b4160c76944c4888d736"]]' | sha256sum | cut -c1-8
# 19b8a4e5
```

## Stop 6 — The leg's outcome and what it hands on

**The leg's outcome**, recorded on the leg task by the platform at SYNTHESIZE: **approved**, reviewer score 91; the edit was applied to the
sealed copy, stayed inside the declared file, and the Reviewer saw the rendered diff. The platform could have forced "needs revision" here
(for example, an edit that did not apply, or a Reviewer that was not shown the diff); it had nothing to force.

**The leg's report is the Author's package, word for word** (12,031 = 12,031 characters). The harness writes no package of its own.

**The range check:** the leg derived nothing; it consumed one value, `10.99.0.0/27`, which the platform found equal to the value leg's
result, and the value leg's own range check found no violations.

**What the program took from this leg:**
- **Node C** received this leg's report and checked the contract's four acceptance checks: same range as the value leg; namespace,
  selector and ports; "one new document, nothing else changes"; the minimal prefix. It graded all four VERIFIED-AGAINST-EVIDENCE. What
  that means here: its context holds the two legs' reports, the contract, the plan and the platform's recorded facts — not the legs'
  harvests and not the Git file. So it checked the reports against each other, against the contract and against those facts. For this leg
  it marked one thing ACCEPTED-FROM-CLAIMS for that reason: whether the harvest quotes in the report match the file. Verdict APPROVED,
  0 blocking, confidence 92.
- **The program's release check** (`programReleasable: true`) combined this leg's outcome (approved), its range check, Node C's verdict and
  whether every leg's result reached the program.
- **The Kubernetes change gate** was released by the program owner at 08:47:14Z, after the leg completed (08:46:19Z).

## Stop 7 — Where a reader starts: the program report

**Where:** the program's own task (see *Where to click*) → **Agents → Artifacts** → `report.md` (9,608 characters). A reader of the
program starts here, not in the leg.

**Who wrote what.** Authorship matters because an agent's text can be wrong, while the apply steps and gate releases at the end of this
report come from stored records.

| Part | Written by |
|---|---|
| One section per leg | the *Program Report Composer*, an agent (Opus 5.5), from the two leg reports only; it made no tool calls (28 s) |
| "Reviewer warnings (non-blocking)" | the platform, copied from the reviewers' recorded verdicts |
| "How to understand and apply this change" | **the platform**, from stored records; no agent writes it |

**(a) One section per leg, pointing to the leg's report.** The Composer restates what each leg states, keeps each leg's scope words, and
ends each section by pointing to the leg's report rather than retyping its detail:
- *"The change, its checks and its rollback are in the report of leg* Admit only the published exporter range to the trading telemetry
  receiver*."*
- *"The derivation and its arithmetic are in the report of leg* Derive the smallest aligned IPv4 range covering every telemetry-exporter
  address on ceos1 and ceos2*."*

It keeps what the leg did **not** do:
- On the checks: "Each check has an expected output that the leg states. **None has been run in this leg.**"
- On the pod count: "**0** objects in the declared Git file carry `app.kubernetes.io/component: telemetry-receiver`", followed by the
  leg's own words that no live cluster was read.
- On drift: "no live cluster was read this leg, no comparison occurred, and no claim of 'no drift' is made."
- The untested premises, **quoted verbatim from the leg**:

  > the policy's source-address matching assumes the receiver observes exporters' real source addresses (no NAT) — unconfirmed from
  > this leg's own reads.

  > **Source-address fidelity assumption (UNTESTED, Git-only leg):** This policy's `ipBlock` match on `10.99.0.0/27` is only effective if
  > the telemetry receiver's NetworkPolicy enforcement point observes exporters' **real, unmodified source IP addresses** — i.e. no
  > SNAT/masquerade occurs on the path between the fabric loopbacks (ceos1/ceos2) and the `trading` namespace's pod network. This leg
  > has no live-read source declared and cannot confirm this from any read it performed.

The reviewer-warnings part lists the value leg's two non-blocking lines, `git-file-only — ceos1` and `git-file-only — ceos2`: that leg,
too, read only Git files.

**(b) The platform's section.** The report ends with "How to understand and apply this change", headed "Written by the platform from
stored task records, not by an agent." It is built from task records, the leg's edit receipt, the stored base copy and the gates'
completion records, and it names the leg reports instead of summarising them. For this run it says:
1. **Understand the value** — read the value leg (task `cmxbl2svh000syx1o6re1fz2o`).
2. **See the change** — read the change leg (task `cmxbl39uq0014yx1ognpfdeej`): "Its edit block is the change; the same report lists the
   checks to run and the rollback."
3. **Apply** — "make its edit to `/k8s/sample-workloads.yaml` in `paichart/paichart-configs` at commit
   `ad18956f2d8957e1406fb43e0682246a517a71a6`, then run the checks its report lists."
4. **Undo** — "restore `/k8s/sample-workloads.yaml` to the content at the commit above, and delete any object the change added
   (restoring a file does not remove an object the change created)."
5. **What was not tested** — each leg's report lists its untested premises.

It then lists the three gates, each with who released it and when, taken from the gate task's stored completion record. In this run the
program owner released all three on 2026-12-06: the plan gate at 08:34:03 UTC, the range gate at 08:38:02 UTC and the Kubernetes change
gate at 08:47:14 UTC. The section prints "released" only where such a record exists. In this run it does not describe the change as
approved, safe or tested.

**What releasing a gate does, and does not do.** Releasing a gate marks that gate task completed, which lets the work that waits on it
start: the plan gate let both legs start, and the range gate let this leg start. The Kubernetes change gate held only the program's
completion; Node C and the Composer had already started (08:46:50Z) before it was released. Releasing a gate does not deploy anything,
does not change Git or a cluster, and does not run the checks: it records that a person looked and said go.

## The leg in numbers

| | |
|---|---|
| Agents | 4 (read, design, write, check) + the leg's harness (2 runs) |
| Tool calls | Harvester 1 (one Git file read); Architect, Author and Reviewer only comment on their task; harness 18 + 12 |
| Wall time | about 8 minutes (harness start 08:38:08Z → leg complete 08:46:19Z) |
| Cost | $2.17 for the leg; $5.68 for the whole program (17 agent runs) — from stored token counts at the platform's pricing table |
| Output | one edit applied to the sealed copy (+20/−3 on H1: 17 new lines), 4 offline checks with expected output (not run), rollback `restore H1` |
| Read from a cluster | nothing (Git only) |
| Deployed to Git or a cluster | nothing (a person deploys it through their own flow) |

<details>
<summary>For auditors — the stored field names behind this walkthrough</summary>

All on production records of this run; ids are the executions named in the sources of each stop.

- **Leg task** `cmxbl39uq0014yx1ognpfdeej` metadata: `protocol: kubernetes-gitops-protocol`; `qualityGate {outcome: approved, reviewerScore: 91,
  reviewerPresent: true, heldEdit {state: applied, inScope: true, reviewerSaw: rendered, forced: false, agentOutcome: approved}}`;
  `pipelineStageId cmxblbya7005iyx1oe90a70ak`; `deliverableSourceTaskId` = the Author task; `interfaceContractSource {source: plan, arm: create,
  legBaseline.equalsPlan: true}`; `configSourcesSnapshot` (one `git-file` entry). Contract: `inputContext.interfaceContract`.
- **Harvester** `cmxbld7el006kyx1oavesvx06` `result.json`: `heldBytes` (1 file, 63 lines, `storedBytes` 1,473, `redactedFiles` 0);
  `held-bytes.manifest.json` `sourceRevision ad18956f…`; `quoteFidelity` `all-quotes-complete`; `configSourceReads` `notRead: 0`,
  `undeclaredGitFileReads: 0`; `liveEvidence` `git-only`; `gitLiveDrift` `not-checked` / `no-live-read-source`; `platformDriftCalls`
  `no-live-read-source`; `markerPresence.harvestedAllocations` true.
- **Architect** `cmxbldt0i007oyx1ovbybxq4o`: `chainedContext` 2/2, 13,067 chars, `anyTruncated` false.
- **Author** `cmxblf1b10081yx1ox1udwrgo`: `chainedContext` 3/3, 22,524 chars. `edit-application.manifest.json`: `state applied`, `refWrite committed`,
  `baseRefId ch0985bt4bid9sqmilhpik6x1`, `candidateRefId cbs46mds6umz9094yslbyza8o`, `r9Version`, `viewVersion`, `edits[0].positions [61]`,
  `searchLines 3`, `replaceLines 20`, `refusals []`, `rollback ["H1"]`. `result.json`: `editApplication` (applied 1/1, `baseHash8 9452f51b`,
  `candidateHash8 6eebec82`, `candidateDigest8 19b8a4e5`); `markerPresence.consumedValues` true; `formCheck` 0 hits; `rollbackContainment`
  not checked, `restore-is-held-base`; `quoteFidelity` `no-pairable-quotes`; `applyBlockPlaceholder` 0; `liveEvidence` `git-only`.
  Held refs: BASE and CANDIDATE `redactedCount 0`, `lineCount` 63 / 80.
- **Reviewer** `cmxblgway002fyx1noiw5cnog`: `reviewerVerdict` (approved, 0 blocking, 0 warnings, `evidenceGrading` verified 2 / accepted 2);
  `chainedContext.inheritedSkipped` `role-excluded`; `reviewedEditDiff` `{state: rendered, authorExecutionId cmxblf1b…, candidateDigest8 19b8a4e5,
  diffSha8 268f56c2}`. The Reviewer's own report is suppressed (`suppressDefaultReportMd`).
- **Leg SYNTHESIZE** `cmxbljtk8008eyx1o7b64xpau` `pipeline-index.json`: `reportMdSource {mode: upstream}` (report.md 12,031 = Author 12,031);
  `derivationContainment` `consuming-leg-consumed-discharged`, `upstreamContainment` `checked-clean`, 0 violations; `verdictFreshness: same`;
  `reviewerWarnings` 0; `dialectLint` not checked (`no-banned-token-list`); `liveEvidence` `git-only`.
- **Program root** `cmxbky4qk000kyx1ne8i9e8wi`: `programReleasable: true`, `qualityGate {approved, 91}`. Final `pipeline-index.json`
  `programApplyGuide` (`reason: built`) holds the legs, the edit's file at `sourceRevision`, and each gate's release time. Node C
  `cmxbll1hf0096yx1oys2m827n` `reviewerVerdict` approved, `evidenceGrading` verified 9 / accepted 2. Composer `cmxbll1fz0092yx1oien99oep`: no
  tool calls, `chainedContext` 2/2.

</details>
