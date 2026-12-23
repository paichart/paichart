# Run walkthroughs — what a program run used and produced, stop by stop

**Audience:** someone preparing to demo or explain a run (a sales engineer, a customer's network or platform engineer). They have the GUI and
the repo, but not the internals.

**Shape:** every walkthrough uses the same stops. At each stop it gives:
- **where** to click;
- **what you see**;
- **what it means**;
- a **key takeaway** (one line you can say to a customer);
- what the platform recorded on top (the "facts").

Each walks one real run as its worked example, so every number can be checked. Internals are named only where a demo needs them.

**Worked example:** the kept-file telemetry program, root `cmvr9hd78000uyxvn32ctl8xc`, POV "Telemetry Export Authorisation — Kept Files"
(2026-10-27/28).
The run dates from before 2026-11-11, when the configuration repository was `paichart/paichart-lab-configs`. That repository is
retired; the same files are now in `paichart/paichart-configs`.

| Walkthrough | Covers | Status |
|---|---|---|
| `PROGRAM-WALKTHROUGH.md` | requirements.md, the program task (3 runs), Program Architect and plan, gates, the value leg, producer, Node C, program synthesis and the release AND; leg task vs the agents inside it | done (draft 2026-10-28) |
| `K8S-LEG-WALKTHROUGH.md` | the reference run (root `cmxcmwpz4005vyxifnpp2r1e5`, 2026-12-07, git-only, pov-program 2.3.2): the kubernetes-gitops leg (harness, Harvester, Architect, Author, Reviewer, leg synthesis), a demo-user apply recipe, and where a reader starts — the program report, which opens with the platform-written apply section | done (rewritten 2026-12-07) |
| `TERRAFORM-LEG-WALKTHROUGH.md` | the terraform-iac leg (state never held, planted artifacts and injection, plan-based validation) | done (draft 2026-10-28) |
| `OBSERVABILITY-LEG-WALKTHROUGH.md` | a later run (root `cmww10alv000kyxuysy9wyzct`, 2026-11-25, observability-config 1.12.0): three observability legs sharing one `## Config sources` block, the read rule, the Git-versus-served comparison, the gates and the facts to check | done (rewritten 2026-11-26) |
| `REPORT-PIPELINE-WALKTHROUGH.md` | a security report pipeline (task `cmxwnnm0d01cpyxc347best28`, 2026-12-21, triage brief v4.18): the brief part by part, the four agents (Acquirer, Harvester, Editorial Writer, Publication Reviewer), the hub calls and counts, the platform-written suggestions and coverage, the report gate, and the hand-off to a program; addresses masked | done (2026-12-23) |
| `NETWORK-LEG-WALKTHROUGH.md` | the network legs: A. value (derivation, arithmetic, containment); B. change (Device sources, Git and device bases, redaction, apply procedure, forced outcomes, Git-vs-device comparison) | done (draft 2026-10-28) |

**Start here for the idea underneath every tour:** [`READING-A-RUN.md`](../READING-A-RUN.md) — facts versus verdicts, the list of signals a run records (what each proves and cannot prove), how a release is composed, the hand-read checklist, and what nothing checks.

**Companion guides (the reference, not the tour):** [the pipeline guide](../PIPELINES.md) (how to run, read results, forced outcomes, applying
a kept-file package) · [the program guide](../PROGRAMS.md) · [Troubleshooting a run](../TROUBLESHOOTING-A-RUN.md).
