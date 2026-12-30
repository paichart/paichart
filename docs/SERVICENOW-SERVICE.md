# ServiceNow: from a ticket to a change package, and back

> **Status: in development.** This page describes what the ServiceNow connection will do. It has not yet been used with a live
> ServiceNow. Everything pAIchart needs to work with it, or with any other MCP server, is already included under pAIchart's licence. The
> ServiceNow MCP server itself is offered separately to enterprise customers who need it.
> [Ask for early access](#ask-for-early-access) if you would like to try it with us.

**For:** a team that manages changes in ServiceNow, and the ServiceNow administrator who would set the connection up.

An engineer works in an AI chat such as Claude, connected to pAIchart. They read a ticket, have pAIchart write and review the change,
approve it, and attach the finished change package to the ticket, without leaving the chat. **It never applies a change, and it
never approves one in ServiceNow.**

## Who does what

| pAIchart | ServiceNow |
|---|---|
| Writes the change package: the configuration, the checks and the rollback | Decides who may see or change which ticket |
| Has it reviewed, and records who approved it at each gate | Runs your own approval: whether and when the change goes ahead |
| Provides each finished file | Holds the ticket, its attachments and its history |

These are two different approvals. pAIchart's gate asks "is this package technically right?". ServiceNow's asks "may we make this
change, and when?". Attach the package before the second one, and the people deciding can read the real configuration and rollback.

## An example

> **Engineer:** What change requests are assigned to me?
> **Claude:** Three. CHG0012345, "Allow telemetry from the branch switches", is in Draft.
> **Engineer:** Read it and draft a program for it.
> **Claude:** Here are the requirements and the plan for two parts. Two things are missing from the ticket: who approves the
> Kubernetes part, and where its configuration is kept.
>
> *The engineer answers, checks the two files and starts the program. pAIchart writes and reviews both packages. The engineer reads
> them and approves each gate.*
>
> **Engineer:** It is finished. Attach the change packages and the program report to CHG0012345, and add a note saying who approved each part.
> **Claude:** Attached three files and added the note.

One ticket can have several programs. The engineer decides.

## What it can do

| Tool | What it does |
|---|---|
| Find and read tickets | Lists and opens the tickets the engineer may see |
| Update a ticket | Adds a note, or fills in texts such as the implementation, test and rollback plans, where the engineer may do so |
| Attach a file | Takes a file from pAIchart by its download link and attaches it unchanged |

**The files.** A program gives you one change package for each part that changes something, and one program report that ties them together
and says who approved what.

## What it never does

- **It never approves, closes or deletes a ticket, or changes its state.** That is done in ServiceNow.
- **It never applies the change.** Your team does, in the way you do today.
- **It never works around ServiceNow's permissions.** Everything is done as the engineer. If they cannot do something in
  ServiceNow, they cannot do it here.
- **It holds no ServiceNow password** and has no shared account. A request that does not say who is asking is refused.

## How sign-in works

The engineer signs in to pAIchart. When pAIchart calls the ServiceNow connection, it sends a short-lived, signed token that says who
they are. ServiceNow checks the signature against pAIchart's public keys, finds the matching ServiceNow user, and applies that
user's own rights. ServiceNow's history then shows the engineer's name.

We have used this kind of sign-in before, with [Snowflake](SNOWFLAKE-SERVICE.md). **With ServiceNow it is designed from its documentation and not tested yet.**

## What you will need

| | |
|---|---|
| **ServiceNow** | A recent release: Zurich or later. We will name the exact release once we have tested it |
| **Trust for pAIchart's keys** | Set by your ServiceNow administrator. ServiceNow must be able to reach pAIchart's public key address over `https` |
| **A matching user** | Each engineer's ServiceNow user is matched to their pAIchart account, by an administrator |
| **The connection itself** | A small service in a container, supplied by us. It runs beside your pAIchart |

We will give you the exact settings with the service.

## Good to know

- **The engineer decides what is attached.** pAIchart says whether a program passed (`programReleasable`), and the engineer tells the
  chat what to attach. Nothing technical stops somebody attaching another file, as in ServiceNow itself.
- **Do not link `programReleasable` to ServiceNow's approval field.** It means that the package passed, not that the business agrees.
- **A ticket is text that other people wrote.** Read what the chat drafts from it before you start a program.
- **pAIchart's agents never act as you there.** Your sign-in is passed on only when you ask from the chat. An agent in a program cannot use it
  (from v1.2.1), so text that an agent reads cannot steer it into your tickets.
- **A download link works for one hour, for anyone who holds it.** Use it for the connection, and do not paste it into a ticket.
- **A ticket that names the devices or systems, where their configuration is kept, who approves each part and how to check the result**
  turns into a program with the fewest questions. See [Writing a ticket](https://github.com/paichart/paichart-configs/blob/main/usecases/WRITING-A-TICKET.md), with an example for each domain.

## Ask for early access

The ServiceNow connection is supplied to enterprise customers. Write to **steve.terry@paichart.com** with your ServiceNow release and the kind of
changes you would start with.
