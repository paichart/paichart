# Snowflake: ask your data questions in the chat, as yourself

> **Status: proven, and supplied on request.** We ran an earlier build of this connection against a real Snowflake account, with a person
> signed in as themselves. It has been updated since, and we test it on your account with you before you rely on it. Everything pAIchart needs to work with it, or with any other MCP server, is already included under pAIchart's licence. The
> Snowflake MCP server itself is offered separately to enterprise customers who need it. [Ask us about it](#ask-us-about-it).

**For:** a team that keeps data in Snowflake, and the Snowflake administrator who would set the connection up.

You work in an AI chat such as Claude, connected to pAIchart. You ask a question about your data, and the answer comes from your own
Snowflake, using your own access. **It reads. It is not for changing data.**

## An example

> **Analyst:** Which tables do we have about change requests?
> **Claude:** Two in the OPERATIONS schema: CHANGE_REQUESTS and CHANGE_APPROVALS.
> **Analyst:** What is in the first one?
> **Claude:** Eleven columns, among them the ticket number, the team, the date it was raised and the date it was closed.
> **Analyst:** How many did each team close last month?
> **Claude:** Here are the counts for six teams, and the query I ran.

## What it can do

| Tool | What it does |
|---|---|
| Run a query | Runs one read-only SQL query and returns the rows: up to 10,000, or the limit the query sets |
| List what is there | Databases, schemas, tables, views and warehouses that you may see |
| Describe a table or view | Its columns, their types and their constraints |

## Who sees what

- **You see what Snowflake lets you see.** Each question runs as you, with your own rights. If you cannot open a table in Snowflake, you
  cannot open it here.
- **Row and column rules keep working.** If your administrator limits which rows or columns a person may see, those limits apply here too,
  because Snowflake knows who is asking. A shared account would get past them.
- **There is no shared account behind your questions.** A request that does not say who is asking is refused. A small service account
  is used only to check that the connection is up.
- **Your Snowflake history shows your name** on each query, not a robot's.
- **Reading only is set in two places.** Every question runs under one read-only Snowflake role that your administrator chooses, whatever
  other roles you have. The connection also turns away commands that change data. The role is the one that counts, because Snowflake
  itself enforces it.

## How sign-in works

You sign in to pAIchart. When pAIchart calls the Snowflake connection, it sends a short-lived, signed token that says who you are.
Snowflake checks the signature against pAIchart's public keys, finds the matching Snowflake user, and applies that user's rights.
Snowflake calls this External OAuth. Your Snowflake password never passes through pAIchart.

## What you will need

| | |
|---|---|
| **Snowflake** | An account with a running warehouse, and an administrator who can add a security integration |
| **Trust for pAIchart's keys** | Set once by that administrator. Snowflake must be able to reach pAIchart's public key address over `https` |
| **A matching user** | Each person's Snowflake login name is the email address they use for pAIchart |
| **A read-only role** | Named in the connection's settings, and granted to each person who will use it |
| **The connection itself** | A small service in a container, supplied by us. It runs beside your pAIchart |

We will give you the exact settings with the service, and customize it where you need something different.

## Good to know

- **Queries use your warehouse, so they use your Snowflake credits.** Ask for a summary rather than whole tables.
- **What a query returns goes into your chat.** Treat it as you would any export, and leave personal data out of the question if you can.
- **pAIchart's agents never act as you there.** Your sign-in is passed on only when you ask from the chat. An agent in a program cannot use it
  (from v1.2.1), so text that an agent reads cannot steer it into your data.
- **Check the query, not only the answer.** Ask the chat to show the SQL it ran, above all for a number you will act on.

## Ask us about it

The Snowflake MCP server is supplied to enterprise customers. Write to **<maintainer-email>** and say what you would like to ask your
data, and which cloud your Snowflake account runs on.
