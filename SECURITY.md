# Security policy

## Reporting a vulnerability
Email **security@paichart.com** (the same contact published at `/.well-known/security.txt`).
Please include steps to reproduce and the version or commit. You will get an acknowledgement within
three business days and a fix or a mitigation plan as quickly as severity warrants; we ask that you
give us reasonable time before public disclosure.

## How pAIchart protects you
- **It never applies a change.** It writes a package; a person applies it.
- **An agent never uses your sign-in on a connected service.** Only a call you make yourself carries it.
- **People see only the projects they may see,** and approvals are recorded.

The details, and what is not covered, are in [docs/SECURITY.md](docs/SECURITY.md).

## Scope
- This repository (the platform: web app + MCP server).
- The hosted service at paichart.app is a separate deployment of this code; findings there are
  welcome at the same address.

## What is *not* a vulnerability
- Anything reachable only by an account the operator has made `SUPER_ADMIN` (that role bypasses the
  permission table by design; see `docs/RUNNING.md` → Roles).
- Self-host misconfiguration that the documented verification steps would have caught
  (`docs/VERIFYING-SELF-HOST.md`) — though a clearer error message is always a welcome issue.

## Supported versions
The `main` branch. There are no maintained release lines yet.
