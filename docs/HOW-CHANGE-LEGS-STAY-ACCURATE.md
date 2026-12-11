# How a change leg makes sure its package is accurate

**Who this is for:** anyone who wants to know why a change package from pAIchart can be trusted, before reading the detail. Each check
named here is described fully, with what it proves and what it cannot, in [READING-A-RUN.md](READING-A-RUN.md).

A **change leg** is the part of a program that writes a change to a system: a network switch's configuration, a Kubernetes manifest,
a Terraform file, an observability config. Its output is a **change package**: the exact edit, the checks to run, and the rollback.
Nothing is ever applied for you; a person applies the package after reviewing it.

## The principle: facts are checked by the platform, judgements are made by agents

AI agents are good at reading, planning and writing, and they can still be wrong, talked into things, or miss a line in front of them.
So pAIchart splits the work. Everything that **can** be checked mechanically is checked by the platform, and recorded as a **fact**.
Agents are asked only for the judgements that cannot be made mechanically, and their answers are recorded as **verdicts**. When a fact
and a verdict disagree, the fact wins, and only ever in the safe direction.

The layers below follow a change leg from start to finish.

## 1. Agents never hold the bytes they change

- **The platform reads and seals the files.** The configuration files a leg may change are fetched by the platform from their source
  (a Git repository, a device, a cluster), stored with a hash, and shown to the agents as views. Secrets are redacted before anything is
  stored or shown.
- **The platform applies the edit, not the agent.** The Author writes its change as search-and-replace edits. The platform applies them
  to the sealed copy and records a **receipt**: each edit matched exactly once, how many applied, and the hash of the result. An edit
  that does not match is refused, never guessed at.
- **The Reviewer sees the platform's diff.** The Reviewer is shown the difference the platform computed between the sealed original
  and the edited copy, not the Author's description of it.

## 2. Values are worked out once, checked, and passed on as data

Some programs need a value worked out first: a free address range, a port, a pool. A **value leg** derives it, and a change leg uses it.

- **The derived value is checked against what was read.** For an address range: every member the leg found sits inside it, it is the
  smallest range that fits, and no other address the leg read falls inside it unlisted.
- **The value travels as data, not prose.** The value leg publishes it in a machine-readable block; the change leg that uses it must
  declare it in its own block, and the platform checks the value it used **equals** the one published. A later agent cannot quietly
  re-derive it differently.

## 3. What an agent quotes is checked against what it read

- **Quoted configuration** must match the source byte for byte, or say what it left out.
- **A rollback** may only restore lines that really exist in what was read.
- **Candidate configuration** is checked for banned tokens and required stanzas for its platform.
- **Validation steps** that call a tool must use the arguments that tool requires (network).
- **A Terraform package** ends with a plan witness — each resource and attribute the change touches — which the platform checks against
  the edits before the review.

## 4. The package's form is checked, and one narrow correction is allowed

A change package has a fixed shape, and some mistakes in it are mechanical — for example, a hand-written diff whose line counts do not
add up. The platform checks the form. For the one class of mistake proven safe to fix automatically (a diff header that under-counts its
lines), the Author gets **one** correction pass, without tools, aimed only at the problems found. Everything else is recorded for the
Reviewer, not corrected. On a self-hosted install this correction pass is off unless `FORM_CORRECTION_ENABLED=true` is set.

## 5. An independent reviewer, shown the evidence

- **A separate agent reviews the package**, with the platform's diff, the receipts and the checks above in front of it.
- **Its verdict is transcribed, not interpreted.** The Reviewer ends with a fixed block — approved or not, the blocking items, a
  confidence — and the platform reads that block literally.
- **It grades its own evidence.** Each finding is marked *verified* (checked against a source) or *accepted* (taken on trust), so a person
  can see how much of the approval rests on checking.

### What the Reviewer does not judge

The Reviewer reads the **package** — the Author's change, the platform's diff, the receipts and the check results — not the raw data the
Harvester read. It therefore cannot see where a quoted line came from, and it is not the check for that: the platform compares every
quote with what was actually read, byte for byte (section 3, `quoteFidelity`). The Reviewer's job is judgement: is the change right,
complete, consistent with the plan, and safe to apply.

### When you think the Reviewer is wrong

A Reviewer can be honest and wrong — for example, calling a correct quote "reconstructed" because it mistook one part of the package for
another. To check:

1. **Read its blocking items and its VERIFIED / ACCEPTED marks.** An item it only *accepted* rests on trust, not on a check.
2. **Check a "fabricated" or "does not match the source" claim against the platform's facts for that leg** — the `quoteFidelity`
   result on its card or in `npm run report:gate`, and the source file itself. Two minutes, read-only.
3. **If the Reviewer was wrong, the leg still stays refused.** The platform never turns a refusal into an approval, and it will not
   re-run the same Reviewer on the same input. Start a fresh run of the change; the refused run keeps its verdict on the record. In a
   program, the refused program can stay parked at its gate, and releasing that gate afterwards only closes the record — the refusal
   stays visible.

## 6. The platform can only make an outcome stricter

When a fact proves a package cannot be trusted as complete — a declared file was never read, an edit did not apply, a source was
refused — the platform sets the leg to **needs-revision**, whatever the agents said. It can never turn a refusal into an approval. The
Reviewer's own verdict stays visible beside the forced one.

## 7. A person decides

A program stops at gates: after the plan, after each value, after each change package. Each gate shows the facts above in one report
(`npm run report:gate`), and nothing moves on until a person releases it. A program's `programReleasable` is a fact about whether every
leg and the program review passed; whether to apply the change is still a person's decision.

## What this does not cover

Some things no check can establish, and the package says so rather than implying otherwise: that the change is the right one for your
business, that a check the package lists has been run (it lists them; you run them), that your live systems match the files the run
read when no live source was declared, and anything the package marks as an untested premise. The full list is in
[READING-A-RUN.md](READING-A-RUN.md), "What nothing checks".

## Report pipelines

A **report pipeline** (protocol name `artifact-synthesis`) — a threat triage, a posture review, a digest — gathers facts and writes a report rather
than a change. It has no sealed copy or receipt, because it changes nothing. Its numbers are kept right a different way: the source or
the hub computes them and the agents only quote them, and the platform checks the quoted numbers after the run. How that works, and what
it cannot promise: [HOW-REPORTS-STAY-ACCURATE.md](HOW-REPORTS-STAY-ACCURATE.md).
