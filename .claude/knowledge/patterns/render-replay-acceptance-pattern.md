# Render-Replay Acceptance Pattern

**Confidence**: 90% ✅ (one production use, 2026-12-05; the method is cheap and the exit rule is mechanical)
**Origin**: PROGRAM-GATE-FACTS-ON-REPORT-RUNS — `cline_docs/reviews/program-gate-facts-report-runs-2026-12-05/`
**Tool**: `scripts/replay-lean-card-render.ts`

## When to use

You are changing how STORED facts are rendered at READ time (the lean card, an operator report, any view built from a stored
artifact) and some readers act on the rendered text — especially an agent gate. Unit fixtures prove the cases you thought of; they
cannot prove which of the thousands of stored records will read differently tomorrow. A nets/fact replay cannot either: it recomputes
facts with today's code, so stored quirks (a field that was wrong for a week in September) are gone from its output.

## The pattern

1. **Dump** every stored artifact the renderer reads, read-only, with the columns the exit rule needs (here: owned-by-a-program,
   protocol stamp). Keep it out of the repo (production data; mode-700 scratch dir).
2. **Render twice** through the REAL path (`pickResultJsonSummary` → `leanFactsLine`): once with the BASE renderer (the file at the
   commit before the change, loaded from git) and once with the new one. Diff per record.
3. **Exit rule, pre-registered and mechanical**: 0 changes on the population that must not move (program-owned cards); every change
   inside the intended population (one protocol); the changed set EQUALS the expected ids; unparseable rows COUNTED and printed.
4. **Commit the script** as the acceptance test; cite its counts in the ledger entry.

## Results (2026-12-05)

1,188 stored `pipeline-index.json` rendered, 0 unparseable: 7 cards changed, all on the 5 standalone report runs; 0 of 559
program-owned cards changed. Before the build, the same method (prototype in a scratchpad) measured that a key on the stored
`no-program-parent` basis ALONE would have moved 29–30 real program-leg cards — which is why the shipped key has a contract conjunct.

## Anti-patterns

- **Replaying the wrong artifact.** Harness facts live in `pipeline-index.json`; a replay over `result.json` finds 0 harness rows and
  looks falsely clean (Fable architectural review). A row count of 0 must fail, not pass.
- **Replaying recomputed facts instead of stored ones** for a READ-time change (the nets replay is the tool for STAMP-time changes).
- **An exit rule written after the run** (it bends to the result).
- **Skipping unparseable rows silently** — they are exactly the old shapes most likely to surprise.

## Pairs with

- A pre-registered **blind read** (Protocol 16) for the wording itself — the replay proves WHICH cards move, never that a person reads
  the moved card correctly (2026-12-05: the replay passed for a wording a blind reader still read as "blocked").
- Protocol 10 § "a verdict word kept beside a scope clause" worked example.
