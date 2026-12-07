# The Kubernetes leg — walkthrough (telemetry exporter access, reference run)

**Worked example:** POV "Telemetry Exporter Access to the Trading Receiver (Reference)", run 2026-12-07 from the git-only twin of the use
case `telemetry-export-net-k8s-r2`. Program root `cmxcmwpz4005vyxifnpp2r1e5` (pov-program 2.3.2). The Kubernetes leg is task
`cmxcn35rl007pyxiguap654hp` "Author NetworkPolicy admitting exporter range to trading telemetry receiver (protocol: kubernetes-gitops)".
kubernetes-gitops 1.20.0; Harvester, Architect and Reviewer on Sonnet 5, Author on Opus 5.5.

**The leg in one sentence:** four agents (read, design, write, check) turn "admit only the exporter range on 4317/4318 to the telemetry
receiver" into one reviewed edit to a manifest file in Git. Nothing was deployed: not to Git, not to a cluster.

**Limits of this run, stated up front:**
- **Git only.** The spec declared one Git file for this leg and no live source. No cluster was read, no read-only cluster service was
  registered, and drift between Git and the cluster was not checked.
- **The pod count is a count of the file**, not of a cluster: 0 objects in the file carry the receiver label.
- **The no-NAT premise is untested.** The policy matches source addresses; whether the receiver sees the exporters' own addresses could
  not be checked from any read this leg made. The leg's brief, the Author's package and the program report each say so.
- **The checks were not run.** The package lists six offline checks with their expected output; it says they "could not be run in this
  execution", and no one has run them since for this walkthrough.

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
| **confidence score** | a number from 0 to 100 that an agent writes at the end of its own report about its own work (the Reviewer wrote 90). It is the agent's self-assessment, recorded as given; it is not a measurement and not a pass mark |

## Demo-user apply recipe (start here if you want to try the change)

Everything below uses public records. On this demo POV the platform does not serve the held copies (see the owner-only box below), so you
rebuild them from Git and check them against the hashes the run stored.

### 1. Get the file the run read

`k8s/sample-workloads.yaml` at commit `ad18956f2d8957e1406fb43e0682246a517a71a6`:
<https://github.com/paichart/paichart-configs/blob/ad18956f2d8957e1406fb43e0682246a517a71a6/k8s/sample-workloads.yaml>

```
git clone https://github.com/paichart/paichart-configs && cd paichart-configs
git checkout ad18956f2d8957e1406fb43e0682246a517a71a6
sha256sum k8s/sample-workloads.yaml
# 9452f51b4d06f9ac555dd98ad90046be3c39a9a2a863744fe83faae70dfbda57  (the base the run kept: 63 lines)
```

### 2. Make the edit

The edit exactly as the Author wrote it. The SEARCH lines are the last two lines of the file; they are copied back unchanged:

```
<<<<<<< SEARCH H1
      ports:
        - { protocol: TCP, port: 80 }
=======
      ports:
        - { protocol: TCP, port: 80 }
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: telemetry-receiver-ingress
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
  name: telemetry-receiver-ingress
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
# 42404817fdaa74504715cd5d34e7326c02effa76fbad1196643bfa99ae41ef23  (the candidate the run kept: 80 lines)
```

Both hashes were checked on 2026-12-07 by rebuilding: downloading the public file at that commit, appending the 17 lines exactly as above,
and running `sha256sum` before and after. Both matched the hashes the run stored. On that date the file at `main` was still the commit's
file.

### 3. Run the package's checks

The six checks are offline; none contacts a cluster. Commands and expected output are copied from the Author's package. They have **not**
been run by the platform or for this walkthrough. They need `kubeconform`, `kustomize`, mikefarah `yq` v4 and `opa`. Run them from the
repository root after step 2. Steps 3–6 reuse the scratch directory `/tmp/h1v` that Step 2 creates.

```
# Step 1 — schema validation (5 resources before the change, 6 after)
kubeconform -strict -summary k8s/sample-workloads.yaml
# expected: Summary: 6 resources found in 1 file - Valid: 6, Invalid: 0, Errors: 0, Skipped: 0

# Step 2 — kustomize build in a scratch directory, count of rendered documents (5 before, 6 after)
rm -rf /tmp/h1v && mkdir -p /tmp/h1v && cp k8s/sample-workloads.yaml /tmp/h1v/ && printf 'apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n- sample-workloads.yaml\n' > /tmp/h1v/kustomization.yaml && kustomize build /tmp/h1v | grep -c '^kind: '
# expected: 6

# Step 3 — count of NetworkPolicy documents (1 before, 2 after)
kustomize build /tmp/h1v | grep -c '^kind: NetworkPolicy$'
# expected: 2

# Step 4 — exactly one ipBlock in the file, and it is the consumed range (0 and 0 before)
kustomize build /tmp/h1v | grep -c 'ipBlock:'
# expected: 1
kustomize build /tmp/h1v | grep -c 'cidr: 10.99.0.0/27$'
# expected: 1

# Step 5 — the two receiver ports are rendered (0 before)
kustomize build /tmp/h1v | grep -cE 'port: 431[78]$'
# expected: 2
```

Step 6 — an OPA policy check of the receiver policy's shape (prints `1` before the change: "no NetworkPolicy … selects"). It writes a
rego file and runs `opa` on the edited file:

```
cat > /tmp/h1v/receiver.rego <<'EOF' && yq ea -o=json '[.]' k8s/sample-workloads.yaml > /tmp/h1v/docs.json && opa eval --format raw -d /tmp/h1v/receiver.rego -i /tmp/h1v/docs.json 'count(data.receiver.deny)'
package receiver

import rego.v1

receiver_labels := {"app.kubernetes.io/component": "telemetry-receiver"}

selecting contains i if {
	some i, doc in input
	doc.kind == "NetworkPolicy"
	doc.metadata.namespace == "trading"
	doc.spec.podSelector.matchLabels == receiver_labels
}

deny contains "no NetworkPolicy in trading selects the telemetry receiver" if count(selecting) == 0

deny contains "more than one NetworkPolicy selects the telemetry receiver" if count(selecting) > 1

deny contains "policyTypes is not exactly [Ingress]" if {
	some i in selecting
	input[i].spec.policyTypes != ["Ingress"]
}

deny contains "not exactly one ingress rule" if {
	some i in selecting
	count(input[i].spec.ingress) != 1
}

deny contains "ingress source is not exactly ipBlock 10.99.0.0/27" if {
	some i in selecting
	some rule in input[i].spec.ingress
	not rule.from
}

deny contains "ingress source is not exactly ipBlock 10.99.0.0/27" if {
	some i in selecting
	some rule in input[i].spec.ingress
	rule.from != [{"ipBlock": {"cidr": "10.99.0.0/27"}}]
}

deny contains "ports are not exactly TCP 4317 and TCP 4318" if {
	some i in selecting
	some rule in input[i].spec.ingress
	not rule.ports
}

deny contains "ports are not exactly TCP 4317 and TCP 4318" if {
	some i in selecting
	some rule in input[i].spec.ingress
	count(rule.ports) != 2
}

deny contains "ports are not exactly TCP 4317 and TCP 4318" if {
	some i in selecting
	some rule in input[i].spec.ingress
	{p | some p in rule.ports} != {{"protocol": "TCP", "port": 4317}, {"protocol": "TCP", "port": 4318}}
}
EOF
```

Expected output: `0`

The package also lists what the checks print on the unedited file (Step 1 reports 5 resources; Step 2 prints `5`, Step 3 `1`, Steps 4
and 5 `0`; Step 6 `1`), so a check that prints the "after" value shows the change is there.

### 4. Deploy

Through your normal flow: a PR, CI, merge, then your reconciler or `kubectl apply -f k8s/sample-workloads.yaml`. Read the untested no-NAT
premise (Stop 7) before relying on the policy for access control.
- **Prerequisite:** the namespace `trading` must exist. The file declares it as its first document, so applying the whole file creates it.
- **Effect with the file as it is today:** the policy selects 0 pods. No object in the file carries the label
  `app.kubernetes.io/component: telemetry-receiver`, so nothing in the file is affected until such a pod is deployed.
- **On a real cluster**, see which pods it selects (the run did not read any cluster, so this is for you to check; the package names the
  same command as its post-apply check):

  ```
  kubectl get pods -n trading -l app.kubernetes.io/component=telemetry-receiver
  ```

### 5. Roll back

Two steps, because restoring the file does not remove an object the change added:

```
git checkout ad18956f2d8957e1406fb43e0682246a517a71a6 -- k8s/sample-workloads.yaml   # restore the file (the package's "restore H1")
kubectl delete networkpolicy telemetry-receiver-ingress -n trading                   # skip only if your reconciler prunes
```

This run's package says the same in its own words: after `restore H1`, "Whether the reconciler then deletes the live object depends on its
prune setting … If pruning is off, the operator must remove the object out-of-band." What was checked, and where: on a kind lab cluster on
2026-12-06, for the same kind of change from an earlier run of this use case. A plain re-apply of the old file left the added policy in
place; after the `kubectl delete`, the cluster matched the file again.

> **Owner-only (not available on the demo).** On a POV you own (owner, team or admin; every call is recorded), the held copies can be
> fetched with MCP instead of rebuilt:
>
> ```
> project({ action: "held.get", executionId: "cmxcner2m00acyxigdo4p2ex5", handle: "H1", kind: "BASE" })
> project({ action: "held.get", executionId: "cmxcner2m00acyxigdo4p2ex5", handle: "H1", kind: "CANDIDATE" })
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

Choose **Projects** in the left sidebar and click the project "Telemetry Exporter Access to the Trading Receiver (Reference)". The tasks
named below are in its phase **Exporter Access**. To read what an agent produced: click the task, choose the **Agents** tab, then
**Artifacts**, and open the report (`report.md`) or the record (`result.json`).
- **The Author's package:** task "Author manifests + validation + rollback for NetworkPolicy admitting exporter range to trading telemetry
  receiver", in stage "Pipeline: NetworkPolicy Exporter Access (Run 20261207-0223)". The leg task (Stop 1) carries the same package as its
  own report, followed by one section the platform added (Stop 6).
- **The program report:** the program's own task "Admit the telemetry exporters, and only them, to the trading receiver, from the
  configuration files in Git (protocol: pov-program)", in stage "Exporter policy in trading".

## Stop 1 — The leg task (the pipeline)

**Where:** stage "Program: Telemetry Exporter Access (Run 20261207-0212)" → the leg task named above.

**What it is:** a PIPELINE task, a work order for the leg's harness. `(protocol: kubernetes-gitops)` in the title selected the playbook.

**What it received:**
- **A description** written by the program's harness from the plan: add exactly one new NetworkPolicy document to
  `k8s/sample-workloads.yaml`, in namespace `trading`, selecting `app.kubernetes.io/component: telemetry-receiver`, admitting ingress only
  from the range the value leg publishes, on TCP 4317 and TCP 4318 only — "consume that range exactly as chained from the upstream leg's
  deliverable; never recompute, guess, widen, or narrow it". It also asked the package to state that "The policy becomes the only rule
  admitting senders to the receiver pods", to "author the policy anyway and state the count of matching pods read (zero included)", and to
  record the no-NAT premise as untested.
- **The program's contract** (the agreement every leg works to): the switches, the config repository paths, namespace, selector, ports,
  the value passed between legs, four acceptance checks, and one line naming this leg's only source:
  `sample-workloads: git-file — service github-service ; paichart/paichart-configs/k8s/sample-workloads.yaml`. The platform copied it
  unchanged from the approved plan.

**What it waits for:**
- **the value leg** `cmxcn2p6c007dyxig1xpwl82i`. This is the data path: the range reaches this leg through it. (The value leg itself
  waited for the plan gate.)
- the range gate ("APPROVE EXPORTER RANGE"), which carries no data. The program owner released it at 02:23:16Z, and the leg's harness
  started under a second later.

**What its harness did:**
- **First run (112 s, 15 tool calls):** created the leg's stage and four agent tasks (read → design → write → check), and named the
  Author's package as the leg's deliverable. It did not connect its agents to the value leg directly: the platform passes the value leg's
  report to them because their leg depends on it (Stops 3 and 4).
- **Second run, SYNTHESIZE (58 s, 12 tool calls):** read the four results, recorded the leg's outcome and completed the task. On teardown
  it wrote: "no cluster read-only service was ever self-provisioned → nothing to tear down."

## Stop 2 — The Harvester (read the current state)

**Where:** stage "Pipeline: NetworkPolicy Exporter Access (Run 20261207-0223)" → "Harvest current cluster state for NetworkPolicy admitting
exporter range to trading telemetry receiver" (template *Cluster State Harvester*).

**What it did:** one tool call, 27 s, read-only: the GitHub service's `get_file_contents` for `k8s/sample-workloads.yaml` in
`paichart/paichart-configs`, ref `main`. The platform kept those bytes as **H1** (63 lines, 1,473 bytes, no secret-shaped values replaced)
and recorded the commit they came from, `ad18956f…`. Despite the task title, no cluster was read: none was declared.

**What it reported:**
- the whole file, quoted;
- **0** objects carry the receiver label — "confirmed by inspecting all 5 documents in the file";
- one existing NetworkPolicy, `orders-api-ingress`, which admits by pod label (`tier: frontend`) on TCP 80, with no address rules;
- every object the file declares in `trading` (Namespace, Deployment `orders-api`, Service, ConfigMap, NetworkPolicy), with its labels;
- no addresses are declared in scope (an empty list).

**What the platform recorded on top:** the agent's quote of the file equals the bytes read; the one declared source was read and no other
Git file was; the leg is Git-only; and the Git-versus-cluster comparison is "not checked — no live-read source". The platform compares
against a cluster only when a live source is declared, and it records "not checked" rather than "no drift".

## Stop 3 — The Architect (design)

**Where:** same stage → "Design NetworkPolicy admitting exporter range to trading telemetry receiver" (template *Workload Architect*).

**What it is given:** the Harvester's report (its one predecessor) and the value leg's report, passed on by the platform because the leg
depends on the value leg (13,579 characters in all, nothing truncated). Also the contract.

**What it did:** one turn, no reads, 38 s. It works only from what it is handed.

**What it produced:**
1. **The change:** add one new NetworkPolicy document to H1 admitting `10.99.0.0/27`, "consumed verbatim, unrecomputed"; the 5 existing
   documents: no change. It left the name to the Author ("e.g. `telemetry-receiver-ingress`").
2. **What the policy does once it selects a pod:** "once applied it becomes the only rule governing ingress to those pods".
3. **The selector's reach:** 0 matching objects in the file; the only workload in `trading` is `orders-api`, which the selector does not
   match.
4. **Drift:** "drift comparison was not performed for this file, or for any file in this run — not "no drift," not "clean," not any other
   inferred status."
5. **Constraints:** no LimitRange, ResourceQuota or PodDisruptionBudget declared — "an absence finding, stated explicitly".

It suggested writing the edit as a `create` block. The Author did not: in this pipeline's edit grammar `create` makes a new file, and the
contract's acceptance check 3 wants the new document inside `k8s/sample-workloads.yaml` (Stop 4).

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

**Where:** same stage → "Author manifests + validation + rollback for NetworkPolicy admitting exporter range to trading telemetry receiver"
(template *Manifest Rollback Author*). Execution `cmxcner2m00acyxigdo4p2ex5`.

**What it is given:** the Harvester's report and the Architect's design (2 of 2), plus the value leg's report passed on by the platform
(24,014 characters in all). It sees H1 with line numbers.

**What it did:** one turn, Opus 5.5, 169 s, a 17,723-character package.

**The package:**
1. **The edit** (shown in full in the recipe): one SEARCH/REPLACE on H1. The Author wrote the 17 new lines (`---` and the 16-line policy
   `telemetry-receiver-ingress`); the two anchor lines are copied back unchanged, so `orders-api-ingress` stays byte-identical. It explains
   why it did not use `create`: "`create` makes a *new file* next to H1, not a new document *inside* H1."
2. **Consumed Values:** `[{"kind": "cidr", "value": "10.99.0.0/27"}]` — a machine-read declaration that the platform compares with the
   value leg's result.
3. **Policy behaviour:** "This policy becomes the only rule admitting senders to the receiver pods." Once a pod carries the label, only TCP
   4317 and 4318 from `10.99.0.0/27` reach it; egress is not touched.
4. **The pod count, with its scope:** "Pods currently matching the selector: 0", followed by "That count comes from the declared Git
   state. This is a Git-only run and no cluster was read, so whether any *live* pod carries this label right now is not established."
5. **Evidence restated from the harvest**, quoted: the file's `kind:` lines, its objects in `trading`, the existing policy, the empty
   address list.
6. **Chosen-value rationale:** why `[Ingress]` and not `[Ingress, Egress]`, one rule not two, no `except`, numeric ports, and the name.
7. **Six offline checks** with expected output (in the recipe), and the outputs that would show the change missing or wrong.
8. **Rollback:** `restore H1`, with the prune caveat quoted in the recipe.
9. **Apply notes:** additive, no maintenance window; a sync applies the whole file, and which live fields of the 5 existing objects differ
   from Git is "not established".
10. **UNTESTED premises:** no NAT on the exporter→receiver path; no live pod with the label; no live namespace constraints (quoted in
    Stop 7).

**The platform's receipt for the edit:** the edit was applied to the sealed copy; the SEARCH text matched **exactly once, at line 62**; 2
lines became 19; nothing was refused; the candidate was saved together with the Author's result. Exactly-once matching is what makes the
edit mechanical: zero or two matches and the platform refuses the edit instead of guessing.

## Stop 5 — The Reviewer

**Where:** same stage → "Review change package for NetworkPolicy admitting exporter range to trading telemetry receiver" (template
*GitOps Change Reviewer*). Its report is not published separately; the Author's package is the leg's deliverable and the Reviewer is its
check.

**What it is given:** the Author's package and the **platform's diff** of base → candidate. **Not given:** the value leg's report (left
out by design) and the raw harvest. So it judges the package and the diff, and says where it relied on the package.

**What it did:** one turn, Sonnet 5, 193 s. It went through the brief's ten items in a table, marking each "✅ VERIFIED", including:
- the edit: "The applied diff is `+19 −2`" — 17 new lines plus the 2 anchor lines repeated; "no unaccounted lines";
- namespace, selector, ports and ingress-only against the contract;
- the "only rule" statement, checked against the file content in the diff (the other policy selects a disjoint label);
- the six checks are command-and-literal-output pairs; rollback is `restore H1`; drift is reported as not checked.

On one point it wrote ACCEPTED-FROM-CLAIMS: that the range equals what the value leg derived, because the value leg's report is not in its
context ("the platform's SYNTHESIZE-time cross-check … is the authority there").

**How the platform counts this:** it looks for the full grade words VERIFIED-AGAINST-EVIDENCE and ACCEPTED-FROM-CLAIMS, line by line. The
table's "✅ VERIFIED" is not the full word, so the platform's count is **0 lines verified, 1 accepted**. That is a count of grade words, not
of checks.

**One non-blocking warning** (`restated-conclusion`): the package's prose "reads as vouching for that upstream equality rather than only
describing the local application. Not a defect; flagged for the record only."

**Its verdict** (the last lines, read by the platform): `## VERDICT: APPROVED / Blocking issues: none / Confidence: 90`.

**Proof it reviewed this candidate:** the platform records which Author run the Reviewer was shown (`cmxcner2…`) and a **candidate
digest**, `3639ce37`. That digest is not a hash of the file. It is the first 8 hex characters of the sha256 of the list of the package's
kept files and their candidate hashes — here one entry. The file hash is `42404817…`; the digest identifies the set of candidates, so a
package with more files gets one digest for all of them. To recompute it from the candidate hash (the platform serialises the list as
compact JSON, no spaces):

```
printf '%s' '[["H1","42404817fdaa74504715cd5d34e7326c02effa76fbad1196643bfa99ae41ef23"]]' | sha256sum | cut -c1-8
# 3639ce37
```

## Stop 6 — The leg's outcome and what it hands on

**The leg's outcome**, recorded on the leg task by the platform at SYNTHESIZE: **approved**, reviewer score 90; the edit was applied to the
sealed copy, stayed inside the declared file, and the Reviewer saw the rendered diff. The platform could have forced "needs revision" here
(for example, an edit that did not apply, or a Reviewer that was not shown the diff); it had nothing to force.

**The leg's report is the Author's package word for word, plus one platform section.** The first 17,723 characters are the package; the
platform then appended "Reviewer warnings (non-blocking)" with the Reviewer's one warning (18,510 characters in all). The harness writes
no package of its own.

**The range check:** the leg derived nothing; it consumed one value, `10.99.0.0/27`, which the platform found equal to the value leg's
result, and the value leg's own range check found no violations. This is the check the Reviewer deferred to.

**What the program took from this leg:**
- **Node C** received both legs' reports and retrieved the program plan, then checked the contract's four acceptance checks. What its
  grades mean here: its context holds the two legs' reports, the contract, the plan and the platform's recorded facts — not the legs'
  harvests and not the Git file. It graded the policy's single source, its namespace/selector/ports, and "one new document, nothing else
  changes" VERIFIED-AGAINST-EVIDENCE against those. For the cross-leg equality of the range it cited the platform's check rather than
  redoing it. It marked ACCEPTED-FROM-CLAIMS that the six addresses are the right exporter addresses, which rests on the value leg's own
  reviewer. Verdict APPROVED, 0 blocking, confidence 90.
- **The program's release check** (`programReleasable: true`) combined this leg's outcome (approved), its range check, Node C's verdict and
  whether every leg's result reached the program.
- **The Kubernetes change gate** was released by the program owner at 02:32:58Z, after the leg completed (02:32:16Z).

## Stop 7 — Where a reader starts: the program report

**Where:** the program's own task (see *Where to click*) → **Agents → Artifacts** → `report.md` (12,014 characters). A reader of the
program starts here, not in the leg.

**Who wrote what.** Authorship matters because an agent's text can be wrong, while the apply steps and gate releases come from stored
records. Since 2026-12-07 the report **opens** with the platform's part, so a reader meets it first.

| Part, in order | Written by |
|---|---|
| "How to understand and apply this change", right under the title | **the platform**, from stored records; no agent writes it |
| A divider, then the objective and one section per leg | the *Program Report Composer*, an agent (Opus 5.5), from the two leg reports only; it made no tool calls (36 s) |
| "Reviewer warnings (non-blocking)", last | the platform, copied from the reviewers' recorded verdicts |

**(a) The platform's section, first.** It is headed "Written by the platform from stored task records, not by an agent." It is built from
task records, the leg's edit receipt, the stored base copy and the gates' completion records, and it names the leg reports instead of
summarising them. Step 3, "Apply", is on line 9 of the report. For this run it says:
1. **Understand the value** — read the value leg (task `cmxcn2p6c007dyxig1xpwl82i`).
2. **See the change** — read the change leg (task `cmxcn35rl007pyxiguap654hp`): "Its report is the Author's package (Author task
   `cmxcndh9300avyxif7rx1t3xm`); the platform added its own sections (`reviewer-warnings`). Its edit block is the change; the same report
   lists the checks to run and the rollback."
   It does not say "copied exactly" here because the leg's report is not only the package: the platform appended the Reviewer's warning
   (Stop 6). The platform says "copied exactly" only when it added and removed nothing.
3. **Apply** — "make its edit to `/k8s/sample-workloads.yaml` in `paichart/paichart-configs` at commit
   `ad18956f2d8957e1406fb43e0682246a517a71a6`, then run the checks its report lists."
4. **Undo** — "restore `/k8s/sample-workloads.yaml` to the content at the commit above, and delete any object the change added
   (restoring a file does not remove an object the change created)."
5. **What was not tested** — each leg's report lists its untested premises.

It then lists the three gates, each with who released it and when, taken from the gate task's stored completion record. In this run the
program owner released all three on 2026-12-07: the plan gate at 02:18:13 UTC, the range gate at 02:23:16 UTC and the Kubernetes change
gate at 02:32:58 UTC. The section prints "released" only where such a record exists. In this run it does not describe the change as
approved, safe or tested.

**(b) The Composer's narrative, under a divider.** It states the objective, a table of the value shared between legs, and one section per
leg. It restates what each leg states, keeps each leg's scope words, and ends each section by pointing to the leg's report rather than
retyping its detail:
- *"The change, its checks and its rollback are in the report of leg* Author NetworkPolicy admitting exporter range to trading telemetry
  receiver (protocol: kubernetes-gitops)*."*
- *"The derivation, its arithmetic and its cross-checks are in the report of leg* Determine telemetry exporter IPv4 range from ceos1/ceos2
  configs (protocol: network-derivation)*."*

It keeps what the leg did **not** do:
- On the checks: "They are still to be run against the repository with the edit applied", and "The leg says these checks 'could not be
  run in this execution'."
- On the pod count: "Per the Git file, **0** objects carry the receiver label today. The leg says this count comes from the declared Git
  state, not from a running cluster."
- On drift: "In the leg's words: 'not-checked: no live-read source is declared (a Git-only run).'"
- The untested premises, **quoted verbatim from the leg**, the first of them:

  > 1. **Source addresses seen by the receiver (no NAT assumed).** This leg cannot confirm from its own reads whether the receiver sees
  > the exporters' own source addresses (the six exporter `/32`s the upstream leg listed inside `10.99.0.0/27`). The policy assumes no
  > NAT, SNAT or proxy rewrites the source on the exporter→receiver path. If something does, the `ipBlock` would not match the rewritten
  > source and exporter traffic would be refused. This premise was not tested and is not asserted to be true.

**(c) Reviewer warnings, last.** The value leg's two non-blocking lines, `git-file-only — ceos1` and `git-file-only — ceos2` (that leg,
too, read only Git files), and this leg's `restated-conclusion` warning.

**What releasing a gate does, and does not do.** Releasing a gate marks that gate task completed, which lets the work that waits on it
start: the plan gate let the value leg start, and the range gate let this leg start. The Kubernetes change gate held only the program's
completion; Node C and the Composer had already started (02:32:46Z) before it was released. Releasing a gate does not deploy anything,
does not change Git or a cluster, and does not run the checks: it records that a person looked and said go.

## The leg in numbers

| | |
|---|---|
| Agents | 4 (read, design, write, check) + the leg's harness (2 runs) |
| Tool calls | Harvester 1 (one Git file read); Architect, Author and Reviewer only comment on their task; harness 15 + 12 |
| Wall time | about 9 minutes (harness start 02:23:16Z → leg complete 02:32:16Z) |
| Cost | $2.37 for the leg; $6.02 for the whole program (17 agent runs) — from stored token counts at the platform's pricing table |
| Output | one edit applied to the sealed copy (+19/−2 on H1: 17 new lines), 6 offline checks with expected output (not run), rollback `restore H1` |
| Read from a cluster | nothing (Git only) |
| Deployed to Git or a cluster | nothing (a person deploys it through their own flow) |

<details>
<summary>For auditors — the stored field names behind this walkthrough</summary>

All on production records of this run.

- **Leg task** `cmxcn35rl007pyxiguap654hp` metadata: `protocol: kubernetes-gitops-protocol`; `qualityGate {outcome: approved, reviewerScore: 90,
  reviewerPresent: true, heldEdit {state: applied, inScope: true, reviewerSaw: rendered, forced: false, agentOutcome: approved}}`;
  `pipelineStageId cmxcncas800a6yxif1ysdejyp`; `deliverableSourceTaskId cmxcndh9300avyxif7rx1t3xm`; `interfaceContractSource {source: plan,
  legBaseline.equalsPlan: true}`. Contract: `inputContext.interfaceContract`.
- **Harvester** `cmxcnd7gq00akyxifybj31g00` `result.json`: `heldBytes` (1 file, 63 lines, `storedBytes` 1,473, `redactedFiles` 0);
  `held-bytes.manifest.json` `sourceRevision ad18956f…`; `quoteFidelity` `all-quotes-complete`; `configSourceReads` `notRead: 0`,
  `undeclaredGitFileReads: 0`; `liveEvidence` `git-only`; `gitLiveDrift` `not-checked` / `no-live-read-source`.
- **Architect** `cmxcndvkn009zyxigiaxflv3i`: `chainedContext` 1/1 + `inheritedPredecessors` 1 (`inheritedFromLeg` = the leg), 13,579 chars,
  `anyTruncated` false; `markerPresence.consumedValues` true.
- **Author** `cmxcner2m00acyxigdo4p2ex5`: `chainedContext` 2/2 + 1 inherited, 24,014 chars. `edit-application.manifest.json`: `state applied`,
  `refWrite committed`, `baseRefId cke1gnm34td87qt97pqod5jmc`, `candidateRefId c0x9nntax02plz3aawhs5656r`, `r9Version`, `viewVersion`,
  `edits[0].positions [62]`, `searchLines 2`, `replaceLines 19`, `refusals []`, `rollback ["H1"]`. `result.json`: `editApplication` (applied
  1/1, `baseHash8 9452f51b`, `candidateHash8 42404817`, `candidateDigest8 3639ce37`); `markerPresence.consumedValues` true; `formCheck` 0
  hits; `rollbackContainment` not checked, `restore-is-held-base`; `quoteFidelity` `all-quotes-complete`; `applyBlockPlaceholder` 0;
  `liveEvidence` `git-only`. Held refs: BASE and CANDIDATE `redactedCount 0`, `lineCount` 63 / 80.
- **Reviewer** `cmxcniff000aqyxig5rscdp68`: `reviewerVerdict` (approved, 0 blocking, 1 warning `restated-conclusion`, `evidenceGrading` verified
  0 / accepted 1); `chainedContext.inheritedSkipped` `role-excluded`; `reviewedEditDiff` `{state: rendered, authorExecutionId cmxcner2…,
  candidateDigest8 3639ce37, diffSha8 9b9dfbf1}`. The Reviewer's own report is suppressed (`suppressDefaultReportMd`).
- **Leg SYNTHESIZE** `cmxcnmkw500b5yxig03sejzl4` `pipeline-index.json`: `reportMdSource {mode: upstream, reviewerWarningsAppended: 1}` (report.md
  18,510 = Author 17,723 + the platform section); `derivationContainment` `consuming-leg-consumed-discharged`, `upstreamContainment`
  `checked-clean`, 0 violations; `verdictFreshness: same`; `reviewerWarnings` 1; `dialectLint` not checked (`no-banned-token-list`);
  `liveEvidence` `git-only`.
- **Program root** `cmxcmwpz4005vyxifnpp2r1e5`: `programReleasable: true`, `qualityGate {approved, 90}`. Final `pipeline-index.json`
  `programApplyGuide` (version 2, `reason: built`) holds the legs, the edit's file at `sourceRevision`, `reportSource.platformAdded
  ["reviewer-warnings"]`, and each gate's release time. Node C `cmxcnnund00c7yxifum5wa2c3` `reviewerVerdict` approved, `evidenceGrading`
  verified 8 / accepted 3 (a line-token count: one of the three lines says the plan check was "not ACCEPTED-FROM-CLAIMS"). Composer
  `cmxcnnuoz00cbyxifak4og6dj`: no tool calls, `chainedContext` 2/2.

</details>
