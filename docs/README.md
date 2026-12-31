# pAIchart documentation

Everything you need to install, run and operate pAIchart starts on this page. Pick the heading that matches what you are doing.
A word you do not know: [GLOSSARY.md](GLOSSARY.md). What changed in each release: [CHANGELOG.md](CHANGELOG.md). What pAIchart
does not do or check yet: [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md).

The `.claude/` directory holds two agents for Claude Code and the maintainers' development method (protocols and patterns). You do
not need it to install or run pAIchart.

## Install

| Document | What it gives you |
|---|---|
| [INSTALL.md](INSTALL.md) | Every command, in order, from a bare Ubuntu 24.04 machine to Claude Code talking to your own pAIchart. About an hour. |
| [FIRST-RUN.md](FIRST-RUN.md) | See a finished run, run the same one on your install with nothing but the configs repository, then a bigger example and a list of others that need no lab. |
| [RUNNING.md](RUNNING.md) | Reference for how pAIchart runs: the two processes, roles, `APP_BASE_URL`, registering services on your own network, production notes — and a short development-mode quick start. |
| [VERIFYING-SELF-HOST.md](VERIFYING-SELF-HOST.md) | Checks that prove your install owns its identity: every token and OAuth document comes from your own `APP_BASE_URL`. |

## See a run before you run one

Sign in at [paichart.app](https://paichart.app). A Claude client signs in with GitHub; a ChatGPT client signs in with Microsoft. A
first sign-in is a demo account: you can browse the demo projects and use any public MCP service. Until the account is promoted
to a standard user, you cannot create or edit projects or run agents. You land on **Projects**, with a short guide to connecting your assistant. Open **Fabric Telemetry Expansion**: a completed
program in which one pipeline works out a free address and a second writes the switch change that uses it. It is the same use case
you can run on your own install: [FIRST-RUN.md](FIRST-RUN.md) gives every call. It is
[`loopback-ceos2/git-only`](https://github.com/paichart/paichart-configs/tree/main/usecases/loopback-ceos2) in the configs
repository, and needs nothing but the files in that repository. More examples to run:
[the configs repository's README](https://github.com/paichart/paichart-configs/blob/main/README.md).

## Administer

| Document | What it gives you |
|---|---|
| [OAUTH-SETUP.md](OAUTH-SETUP.md) | Register your own GitHub, Google or Microsoft sign-in apps. Optional: password sign-in works without them. |
| [SELF-HOST-KEPT-FILES.md](SELF-HOST-KEPT-FILES.md) | How pAIchart reads configuration files from your Git repository, keeps their exact bytes, and changes them only by edits. |
| [INSTALL.md, step 9](INSTALL.md#9-your-first-external-service--a-remote-mcp-server-through-the-hub) | Connect your own services to the hub: a remote MCP server, the browser service, the GitHub file source. |
| [systemd/](systemd/) | The two service units the install guide uses to keep pAIchart running across reboots. |

## Operate

| Document | What it gives you |
|---|---|
| [Projects, gates, reports and services](PROJECTS-AND-SERVICES.md) | Build a project plan by hand, add an approval gate whose follow-up runs on release, produce a reviewed report with a pipeline, call the services on your hub within the call gate's rules, and use prompts. |
| [How a change leg stays accurate](HOW-CHANGE-LEGS-STAY-ACCURATE.md) | The layers that make a change package trustworthy, in plain language: the platform holds and edits the files, values are checked and passed as data, quotes are checked against what was read, an independent reviewer sees the platform's evidence, the platform can only make an outcome stricter, and a person decides. |
| [How a report keeps its numbers right](HOW-REPORTS-STAY-ACCURATE.md) | Why a report's numbers can be trusted, in plain language: the source or the hub computes every number and agents only quote it, the platform checks quoted numbers after the run, a reviewer and a person still check, and what no check can promise. |
| [How the source data section is checked](HOW-SOURCE-DATA-IS-CHECKED.md) | A report brief can have the platform write its source data from what the services returned, and bind the release to what the agents saw. |
| [A report pipeline or an AI chat](REPORT-PIPELINE-OR-CHAT.md) | When to use a report pipeline instead of calling services in an AI chat, and what it costs. |
| [Writing a report brief for live data](WRITING-A-REPORT-BRIEF.md) | Provisional. How to write the brief for a report pipeline that reads live data (threat triage, posture review, weekly digest) so the report comes out right: code does every count, data passes between agents verbatim, and the reviewer has evidence to check against. |
| [Operator runbook](OPERATING.md) | Run a program from start to finish: launch, check the plan, release gates, read the result. |
| [Gates](GATES.md) | What to check before you release each kind of gate, and how to apply a change package. |
| [Connecting network devices](NETWORK-SERVICE.md) | What pAIchart reads on your switches, routers and firewalls and never does, the three read tools, the `## Device sources` block, working from Git files only, and what the Git-against-device comparison tells you |
| [Connecting a Kubernetes cluster](KUBERNETES-SERVICE.md) | What pAIchart reads in your cluster and never reads, the `## Config sources` block, the drift check and why a file is "not checked", and what your own Kubernetes service must offer. |
| [Terraform changes](TERRAFORM-SERVICE.md) | What pAIchart reads and never reads for Terraform, the `## Config sources` block, why it computes no drift, and how the package's Plan witness works with your CI plan (Atlantis and others). |
| [Connecting an observability stack](OBSERVABILITY-SERVICE.md) | What pAIchart reads in your monitoring stack and never reads, the ten read tools, how to name the service for one leg or several, the optional `## Config sources` block, and the Git-versus-deployed comparison. |
| [ServiceNow](SERVICENOW-SERVICE.md) | **In development.** From a ticket to a change package and back, in one chat: what it will do, what it never does, what you will need, and how to ask for early access. |
| [Snowflake](SNOWFLAKE-SERVICE.md) | Ask questions of your own Snowflake data in the chat, as yourself: what it can do, who sees what, what you will need, and how to ask for it. |
| [Connecting your own services](CONNECTING-YOUR-SERVICES.md) | Register your team's device, Git and cloud services, share them, and name them in a task or a spec. |
| [How a pipeline works](HOW-IT-WORKS.md) | A short account of how one pipeline runs, what cannot go wrong by construction, and what you can change without code. |
| [Security](SECURITY.md) | What protects a run, the two output guards you control, and the security properties of agents handing work to each other. |
| [Services that run code or free-form queries](CODE-RUNNING-SERVICES.md) | Why a service that runs code or query text (SQL, SPL/KQL, PromQL, code-mode tools) needs more care, what pAIchart does today, what it does not do yet, and what you can do. |
| [Program shapes](PROGRAM-SHAPES.md) | Which shape of program suits which change: one leg, parallel legs, sequenced legs, grouped legs. |
| [Designing a program](design/DESIGNING-A-PROGRAM.md) | The procedure for turning a multi-system objective into a program, from the domains that exist. |
| [Firewall policy use case](design/FIREWALL-POLICY-USE-CASE.md) | A worked decision: one pipeline, parallel legs or sequenced legs for a change across several devices. |
| [Programs](PROGRAMS.md) | Reference on programs: several pipelines coordinated as one change, with values passed between them. |
| [Pipelines](PIPELINES.md) | Reference on a single pipeline: kept files, writing a task, where each device's configuration is read from, reading a result. |
| [Reading a run](READING-A-RUN.md) | How to read a completed run and decide whether to trust it. |
| [Troubleshooting a run](TROUBLESHOOTING-A-RUN.md) | A run has stopped, or you cannot tell whether it has: where it is, why, and what to do. |
| [Known limitations](KNOWN-LIMITATIONS.md) | What pAIchart does not do or check yet, when you would meet each limit, and what to do instead. |
| [GLOSSARY.md](GLOSSARY.md) | Every term these documents use, in plain words. |
| [Walkthroughs](walkthroughs/README.md) | One guided tour per domain (network, Kubernetes, Terraform, observability) and one of a whole program, and one of a [report pipeline](walkthroughs/REPORT-PIPELINE-WALKTHROUGH.md). |

## Two agents that help (Claude Code)

| Agent | What it does |
|---|---|
| `paichart-operator` | Runs a program with you: launches it, explains each gate and what to check, reads the result, and diagnoses a run that has stopped. |
| `paichart-spec-writer` | Works through the spec checklist with you and writes `requirements.md` and `topology.json` for a change of your own. It never decides for you and never launches a run. |

They are in the clone's `.claude/agents/`. To use them from any directory: `mkdir -p ~/.claude/agents && cp ~/paichart/.claude/agents/paichart-*.md ~/.claude/agents/`, then start Claude Code and say, for example, *"use the paichart-operator agent: where is my run?"*

## Write a spec

| Document | What it gives you |
|---|---|
| [Program spec checklist](WRITING-A-SPEC.md) | What a hand-written `requirements.md` must answer, and the checks to run on it before a launch. |
| [paichart-configs](https://github.com/paichart/paichart-configs/blob/main/README.md) | The configuration files of record and the released use cases. Run a `git-only/` one as it is, or copy its shape. |
| [Use cases](../usecases/README.md) | The labs (rigs) you can build for the `git-live/` and `live/` variants, each with its read-only service. |

## Contribute and extend

pAIchart is at v1.0.0 and feedback is welcome: [open an issue](https://github.com/paichart/paichart/issues/new/choose) for a
problem, an unclear page, or a vendor you want to use it with. Issues are public: leave out real configurations and secrets.

| Document | What it gives you |
|---|---|
| [CONTRIBUTING.md](../CONTRIBUTING.md) · [SECURITY.md](../SECURITY.md) | How to contribute, and how to report a vulnerability. |
| [CLAUDE.md](../CLAUDE.md) | How Claude Code is told to work in this repository, and the development commands. |
| [Protocols](../.claude/knowledge/protocols/) | How this code is developed: when a change needs review, how to sweep it, how to test it. They name agents and records the maintainers keep privately. |
| [Design a program](design/DESIGNING-A-PROGRAM.md) | From "could pAIchart do this?" to a validated use case. |
| [Pattern registry](../.claude/knowledge/patterns/PATTERN-REGISTRY.md) | The implementation patterns the code follows. |
| [Descriptor spec](../descriptors/SPEC.md) | How a service you host is described to the hub. |

## Published as-is

- [Verification pack](../verification/README.md) — what each claim was tested against, including the rounds that failed.
- [Protocols](../scripts/seed-protocol-prompts.ts) — the agent-facing contracts are in the platform seed script, exactly as the agents receive them.
- [Academic project briefs](../academic/README.md) — project proposals offered to universities and their students.
- [Demo privacy statement](../PRIVACY-DEMO.md)
