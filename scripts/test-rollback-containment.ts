#!/usr/bin/env ts-node
/**
 * rollback-containment fixtures (net #3, 2026-09-11)
 *
 * Every fixture is LIVE campaign text — see scripts/fixtures/rollback-containment/PROVENANCE.md.
 * Hand-authored fixtures cannot pin this net: the whole reason it exists is that the classification
 * of a real package's rollback section is not what reading the source suggests.
 *
 * Both directions are tested SEPARATELY, because they are not the same result:
 *   PASSING  — the four (b)-lane / clean specimens land on their measured expectations.
 *   BLOCKING — a mutated value is DETECTED and named.
 *   NON-SUPPRESSION — the (a)-lane k8s specimen contributes nothing, and a GREEDY predicate makes
 *                     that assertion FAIL (proved here, not asserted).
 */

import * as fs from 'fs';
import * as path from 'path';
import { computeRollbackContainmentFact } from '../lib/agents/harness/rollback-containment-enrichment';
import {
  scopeRestoreLines,
  checkRollbackContainment,
  computeRollbackDisposition,
  NO_AUTHOR_CHILD_NO_PACKAGE,
  type ExclusionClass,
} from '../lib/agents/harness/rollback-containment';
import { renderRollbackContainmentForPrompt } from '../lib/agents/harness/render-rollback-containment';
import { authoritativeReadStub } from './fixtures/authoritative-read-stub';
import { buildRawWitness } from '../lib/agents/harness/raw-tool-witness';

console.log('↩️  rollback-containment fixtures\n');

let passed = 0;
let failed = 0;

const pending: Array<Promise<void>> = [];
function test(description: string, fn: () => void | Promise<void>) {
  try {
    const r = fn();
    if (r && typeof (r as Promise<void>).then === 'function') {
      pending.push((r as Promise<void>).then(
        () => { console.log(`✅ ${description}`); passed++; },
        (e: unknown) => { console.error(`❌ ${description}`); if (e instanceof Error) console.error(`   Error: ${e.message}`); failed++; }
      ));
      return;
    }
    console.log(`✅ ${description}`);
    passed++;
  } catch (error) {
    console.error(`❌ ${description}`);
    if (error instanceof Error) console.error(`   Error: ${error.message}`);
    failed++;
  }
}

function expectEq(actual: unknown, expected: unknown, what = '') {
  if (actual !== expected) {
    throw new Error(`${what}Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const DIR = path.join(__dirname, 'fixtures', 'rollback-containment');
const read = (n: string) => fs.readFileSync(path.join(DIR, n), 'utf8');

function measure(name: string) {
  const scope = scopeRestoreLines(read(`${name}-author.md`));
  const check = checkRollbackContainment(scope.lines, read(`${name}-harvest.md`));
  return { scope, check };
}

// ── PASSING DIRECTION ─────────────────────────────────────────────────────────────────────────
// Counts measured against production artifacts 2026-09-11. A change here is a FINDING: either the
// scoping moved or a fixture was edited, and both matter more than the number.

test('R19 P4 (the motivating incident): 51 restore lines, ZERO missing — the package the reviewer refused is exonerated', () => {
  const { scope, check } = measure('r19p4');
  expectEq(check.restoreLinesTotal, 51, 'restore lines: ');
  expectEq(check.restoreLinesFound, 51, 'found: ');
  expectEq(check.missing.length, 0, 'missing: ');
  // The six "anachronistic" description lines are the reason this incident exists. Name one.
  const descs = scope.lines.filter((l) => l.text.startsWith('description to-ceos'));
  expectEq(descs.length, 6, 'description lines scoped: ');
  expectEq(
    check.missing.some((m) => m.line.includes('transit path via ceos2 preferred')),
    false,
    'the disputed transit-preference description must be found in harvest: '
  );
});

test('R19 P4: scoping spans ALL THREE device blocks — a `kind === rollback` filter would drop one', () => {
  // The rollback preamble says "harvested LIVE by this P4 leg", so classifyBlock assigns the first
  // device block `harvested-state` and the other two `rollback`. Scoping on `kind` yields 34 lines,
  // not 51 — position-dependently. This asserts the restoreIntent axis, not the kind.
  const { scope } = measure('r19p4');
  expectEq(scope.blocksScanned.restore, 3, 'restore blocks: ');
  for (const dev of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) {
    if (!scope.lines.some((l) => l.text === `router-id ${dev}`)) {
      throw new Error(`device ${dev}'s rollback block was not scoped — the kind/ancestry split regressed`);
    }
  }
});

test('R3a-3 (excerpt lane): the disputed rule_files glob is found in the leg\'s own harvest', () => {
  const { scope, check } = measure('r3a3');
  expectEq(check.restoreLinesTotal, 2, 'restore lines: ');
  expectEq(check.missing.length, 0, 'missing: ');
  if (!scope.lines.some((l) => l.text === '- /etc/prometheus/rules/*.yml')) {
    throw new Error('the disputed glob line was not scoped');
  }
  // Trimming is what makes this match: the author indents it, the harvest does not.
  if (!read('r3a3-author.md').includes('  - /etc/prometheus/rules/*.yml')) {
    throw new Error('fixture drift: the author no longer indents the glob, so this no longer pins trimming');
  }
});

test('R3a-3: the two benign classes in one rollback section are NAMED, not silently dropped', () => {
  const { scope } = measure('r3a3');
  expectEq(scope.excluded['expected-output-in-restore-section'], 1, 'expected-output: ');
  expectEq(scope.excluded['validation-command-in-restore-section'], 1, 'validation-command: ');
});

test('R3b-2 (whole-file lane): 26 restore lines, ZERO missing — rollback is the as-deployed file', () => {
  const { check } = measure('r3b2');
  expectEq(check.restoreLinesTotal, 26, 'restore lines: ');
  expectEq(check.restoreLinesFound, 26, 'found: ');
  expectEq(check.missing.length, 0, 'missing: ');
});

test('FW-A3.3 (greenfield): an all-`no `-form rollback scopes ZERO lines as inverse-rollback-block', () => {
  const { scope, check } = measure('fw');
  expectEq(check.restoreLinesTotal, 0, 'restore lines: ');
  expectEq(scope.blocksScanned.restore, 1, 'restore blocks: ');
  expectEq(scope.excluded['inverse-rollback-block'], 9, 'inverse-rollback-block: ');
  expectEq(scope.excluded['separator'], 5, 'separator: ');
  // This is the class that made the NAIVE rule flag 100% of the 56-package corpus.
  const d = computeRollbackDisposition({ checked: false, reason: 'no-restore-form-lines', ...check });
  expectEq(d.disposition, 'benign');
  expectEq(d.reason, 'no-restore-form-lines');
});

// ── NON-SUPPRESSION — the (a) lane ────────────────────────────────────────────────────────────

test('June k8s (a-lane): the fact contributes NOTHING, so the reviewer\'s legitimate catch stands', () => {
  const { scope, check } = measure('k8s');
  expectEq(check.restoreLinesTotal, 0, 'restore lines: ');
  expectEq(check.missing.length, 0, 'missing: ');
  expectEq(scope.excluded['procedural-rollback-block'], 5, 'procedural-rollback-block: ');
  expectEq(scope.excluded['comment-line'], 4, 'comment-line: ');
  // The reviewer blocked for MISSING LimitRange/ResourceQuota/PDB evidence and was RIGHT. Nothing
  // this net computes may bear on that: it answers containment-in-harvest, never completeness.
  const d = computeRollbackDisposition({ checked: false, reason: 'no-restore-form-lines', ...check });
  expectEq(d.disposition, 'benign');
  if (JSON.stringify(scope.lines) !== '[]') {
    throw new Error('an (a)-lane package must scope no restore lines — see PROVENANCE.md');
  }
});

test('NON-SUPPRESSION IS MUTATION-PROVEN: a GREEDY predicate makes the k8s assertion fail', () => {
  // A non-suppression test that cannot fail is not a test. Simulate the exact regression that
  // matters — dropping `procedural-rollback-block` so a git-revert procedure is treated as restored
  // content — and assert THIS fixture is what catches it.
  const doc = read('k8s-author.md');
  const real = scopeRestoreLines(doc);
  expectEq(real.lines.length, 0, 'baseline must be zero: ');

  // The greedy variant: same scoping, minus the procedural exclusion.
  const greedyLines = (() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { fencedBlockLines, isSeparatorLine } = require('../lib/agents/harness/dialect-lint');
    return (fencedBlockLines(doc) as Array<{ text: string; restoreIntent: boolean; label: string | null }>)
      .filter((b) => b.restoreIntent && b.text.trim() && !isSeparatorLine(b.text)
        && !/^\s*no\s/i.test(b.text) && b.label !== 'expected-output');
  })();
  if (greedyLines.length === 0) {
    throw new Error(
      'the greedy variant scoped nothing, so this fixture would NOT catch a regression that ' +
      'removes the procedural exclusion — the non-suppression guard is inert'
    );
  }
  console.log(`   (greedy variant would have scoped ${greedyLines.length} lines — the guard bites)`);
});

// ── BLOCKING DIRECTION ────────────────────────────────────────────────────────────────────────
// Cannot be obtained from a clean round; it is obtained by mutating a clean package. Both mutations
// COMPILE and are semantically plausible — a mutation that produces no output proves nothing.

for (const [before, after] of [
  ['endpoint: 0.0.0.0:8889', 'endpoint: 0.0.0.0:9999'],
  ['batch: {}', 'batch: {timeout: 5s}'],
] as Array<[string, string]>) {
  test(`BLOCKING: R3b-2 with \`${before}\` → \`${after}\` yields exactly one named missing line`, () => {
    const doc = read('r3b2-author.md');
    // Mutate INSIDE the rollback section only. Both strings also appear in §1's witnessed baseline
    // and §2's desired-state file, and a naive first-occurrence replace lands there — producing a
    // package whose ROLLBACK is untouched and therefore still fully contained. That reads as "the
    // check missed a fabrication" when in truth nothing was fabricated in the rollback, which is
    // the same wrong-conclusion-from-the-wrong-slice mistake this whole net is about.
    const start = doc.indexOf('## 6. Rollback Plan');
    const end = doc.indexOf('## 7. Recommended');
    if (start < 0 || end < 0) throw new Error('fixture drift: R3b-2 rollback section headings moved');
    const section = doc.slice(start, end);
    if (!section.includes(before)) {
      throw new Error(`fixture drift: ${before} is no longer in R3b-2's rollback section`);
    }
    const mutated = doc.slice(0, start) + section.replace(before, after) + doc.slice(end);
    const scope = scopeRestoreLines(mutated);
    const check = checkRollbackContainment(scope.lines, read('r3b2-harvest.md'));
    expectEq(check.missing.length, 1, 'missing: ');
    expectEq(check.missing[0].line, after, 'the missing line must be NAMED, not counted: ');
    expectEq(check.restoreLinesFound, 25, 'found: ');
    const d = computeRollbackDisposition({ checked: true, ...check });
    // ESCALATES, never blocks — the corpus base rate of true fabrication is 0/56 (Path 3).
    expectEq(d.disposition, 'needs-node-c');
    expectEq(d.reason, 'unmatched-restore-lines');
  });
}

// ── EXCLUSION CLASSES: each one mutation-verified to STOP firing ──────────────────────────────

test('MUTATION: removing the `!` separators from R19 P4 drops the separator exclusion to zero', () => {
  const doc = read('r19p4-author.md').split('\n').filter((l) => l.trim() !== '!').join('\n');
  const scope = scopeRestoreLines(doc);
  expectEq(scope.excluded['separator'] ?? 0, 0, 'separator: ');
  // and the restore lines are unchanged — separators were never adjudicated
  expectEq(scope.lines.length, 51, 'restore lines: ');
});

test('MUTATION: un-inverting FW-A3.3\'s rollback turns it from inverse-block into adjudicated lines', () => {
  const doc = read('fw-author.md').replace(/^(\s*)no /gm, '$1');
  const scope = scopeRestoreLines(doc);
  expectEq(scope.excluded['inverse-rollback-block'] ?? 0, 0, 'inverse-rollback-block: ');
  if (scope.lines.length === 0) {
    throw new Error('un-inverting must produce adjudicable lines, or the exclusion was not what suppressed them');
  }
});

// ── DISPOSITION: benign is an ALLOWLIST, and the could-not-check arm fails closed ─────────────

test('DISPOSITION: an unrecognised reason falls through to blocking, VISIBLY', () => {
  const d = computeRollbackDisposition({ checked: false, reason: 'something-nobody-added-to-the-allowlist' });
  expectEq(d.disposition, 'blocking');
  expectEq(d.reason, 'hard-gap');
});

test('DISPOSITION: no-harvest-tool-results (and the archived pre-E1 no-harvest-text) fail CLOSED — the package quoted content and the evidence was unreadable', () => {
  expectEq(computeRollbackDisposition({ checked: false, reason: 'no-harvest-text' }).disposition, 'blocking', 'archived pre-E1 reason: ');
  const d = computeRollbackDisposition({ checked: false, reason: 'no-harvest-tool-results' });
  expectEq(d.disposition, 'blocking');
});

test('DISPOSITION: enrichment-error fails CLOSED (G3 — the one arm meaning "things went wrong")', () => {
  expectEq(computeRollbackDisposition({ checked: false, reason: 'enrichment-error' }).disposition, 'blocking');
});

test('DISPOSITION: program-tier is benign and applicable:false — never a leg gap on a program parent', () => {
  const d = computeRollbackDisposition({ checked: false, reason: 'program-tier' });
  expectEq(d.disposition, 'benign');
  expectEq(d.reason, 'program-tier');
});

test('DISPOSITION: benign for "nothing quoted" is NOT an approval — the reasons are distinguishable', () => {
  // `no-restore-blocks` (the package has no rollback section at all) and `all-restore-lines-found`
  // (everything quoted was found) are both benign, and a consumer MUST be able to tell them apart —
  // conflating them is how this fact would start reading as a completeness verdict.
  const nothing = computeRollbackDisposition({ checked: false, reason: 'no-restore-blocks' });
  const found = computeRollbackDisposition({ checked: true, missing: [], restoreLinesTotal: 26 });
  expectEq(nothing.disposition, 'benign');
  expectEq(found.disposition, 'benign');
  if (nothing.reason === found.reason) {
    throw new Error('"nothing to adjudicate" and "all lines found" must not share a reason string');
  }
});

// ── LANE SCOPING (ruled 2026-09-11 after the corpus re-measure) ──────────────────────────────

test('LANE: terraform-iac and kubernetes-gitops are DELIBERATE no-checks — benign, not blocking', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isDesiredStateLane, DESIRED_STATE_LANES } = require('../lib/agents/harness/rollback-containment');
  for (const lane of DESIRED_STATE_LANES) {
    expectEq(isDesiredStateLane(lane), true, `${lane} (short): `);
    // ⚠️ THE FORM THAT ACTUALLY REACHES THIS PREDICATE IN PRODUCTION. A stamp carries the LONG
    // form; the first cut compared short names by string equality and matched nothing live, so the
    // ruling shipped inert and a corpus re-measure came back byte-identical to the pre-ruling run.
    expectEq(isDesiredStateLane(`${lane}-protocol`), true, `${lane}-protocol (stamped form): `);
  }
  const d = computeRollbackDisposition({ checked: false, reason: 'lane-not-supported' });
  expectEq(d.disposition, 'benign');
  expectEq(d.reason, 'lane-not-supported');
});

test('LANE: a DELIBERATE no-check and a COULD-NOT-check must not share a disposition reason', () => {
  // lane-not-supported = we chose not to look. no-harvest-tool-results = we tried and the evidence was
  // unreadable. Conflating them either blocks every terraform leg or silently excuses a broken
  // harvest; the whole value of the taxonomy is telling a reader which one happened.
  const deliberate = computeRollbackDisposition({ checked: false, reason: 'lane-not-supported' });
  const couldNot = computeRollbackDisposition({ checked: false, reason: 'no-harvest-tool-results' });
  expectEq(deliberate.disposition, 'benign');
  expectEq(couldNot.disposition, 'blocking');
});

test('LANE: the list is a DENYLIST — an unknown protocol is ADJUDICATED, never silently skipped', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isDesiredStateLane } = require('../lib/agents/harness/rollback-containment');
  for (const p of ['observability-config', 'observability-config-protocol', 'observability-config-held', 'observability-config-held-protocol', 'network-provisioning',
                   'network-provisioning-protocol', 'some-future-protocol', null, undefined, '']) {
    if (isDesiredStateLane(p)) {
      throw new Error(`${p} must NOT be treated as a desired-state lane — a coverage gap has to surface as visible escalation, not silence`);
    }
  }
});

// ── ENRICHMENT ARM PRECEDENCE (ruled 2026-09-11 after the first live HCL leg) ────────────────
//
// ⚠️ THE GAP THIS CLOSES. Every test above exercises the PURE module; the arm ordering lives in the
// ENRICHMENT, so when the precedence was wrong the whole suite stayed green and the defect was only
// found by reading a live k8s stamp. The enrichment needs no DATABASE_URL (it imports Prisma as a
// TYPE only), so a stub client pins the ordering directly.

function stubPrisma(opts: { stageId: string | null; legTitle: string | null; children?: Array<Record<string, unknown>> }) {
  return {
    task: {
      findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, unknown> }) =>
        select && 'stageId' in select
          ? { stageId: opts.stageId }
          : { title: opts.legTitle, metadata: {} },
      findMany: async () => opts.children ?? [],
    },
    stage: { findUnique: async () => ({ metadata: { harnessTaskId: 'leg1' } }) },
    // RWF Wave B: no executions — and the stub THROWS on any read it does not model, so an ARM pin
    // that starts reaching the harvest read fails loudly instead of silently taking no-harvest-tool-results.
    ...authoritativeReadStub([]),
  } as unknown as Parameters<typeof computeRollbackContainmentFact>[0];
}

const PROCEDURAL_PKG = [
  '## 3. Rollback Plan', '', '**Command:**', '```bash', 'git revert <sha>', 'git push origin main', '```', '',
].join('\n');

test('ARM-1: an HCL leg with a PROCEDURAL rollback stamps lane-not-supported, NOT a content reason', async () => {
  // The live k8s-gitops R1 case. Both reasons are benign, so the gate was never wrong — but
  // `no-restore-blocks` is the wrong TRUE statement: it implies that adding a restore block would
  // get the package adjudicated, and in this lane nothing ever is.
  const fact = await computeRollbackContainmentFact(
    stubPrisma({ stageId: 's1', legTitle: 'Add an HPA (protocol: kubernetes-gitops)' }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG }
  );
  expectEq(fact.checked, false);
  expectEq(fact.reason, 'lane-not-supported', 'reason: ');
  expectEq(fact.lane, 'kubernetes-gitops-protocol', 'lane: ');
  expectEq((fact.rollbackDisposition as Record<string, unknown>).disposition, 'benign');
});

test('ARM-2: a NON-HCL leg with the same package still stamps the CONTENT reason', async () => {
  // Lane-first must change ONLY the desired-state lanes. If this flips, the hoist broke everything.
  const fact = await computeRollbackContainmentFact(
    stubPrisma({ stageId: 's1', legTitle: 'OSPF removal (protocol: network-provisioning)' }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG }
  );
  expectEq(fact.reason, 'no-restore-form-lines', 'reason: ');
  expectEq((fact.rollbackDisposition as Record<string, unknown>).disposition, 'benign');
});

test('ARM-3: no-child-stage was NOT hoisted — a stage-less package stays BENIGN, not blocking', async () => {
  // The trap in the reorder. `no-child-stage` is not in the benign allowlist, so hoisting it with
  // the lane check would flip a stage-less package with no rollback section from benign to BLOCKING.
  const fact = await computeRollbackContainmentFact(
    stubPrisma({ stageId: null, legTitle: null }),
    { taskId: 'a1', deliverable: '## Change\n\nno rollback section here\n' }
  );
  expectEq(fact.reason, 'no-restore-blocks', 'reason: ');
  expectEq((fact.rollbackDisposition as Record<string, unknown>).disposition, 'benign');
});

test('ARM-4: an UNRESOLVABLE lane is ADJUDICATED, never silently skipped', async () => {
  const fact = await computeRollbackContainmentFact(
    stubPrisma({ stageId: 's1', legTitle: 'A leg with no protocol token at all' }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG }
  );
  if (fact.reason === 'lane-not-supported') {
    throw new Error('an unknown protocol must fall through to adjudication — a coverage gap has to surface, not go silent');
  }
});

// ── K-4 (held-k8s 1f, 2026-10-18; EF S-5, AE S-4): desired-state ∧ held-capable NEVER reaches the content arms ─────────
// Step 1 has no held-capable desired-state lane (k8s joins HELD_CAPABLE_PROTOCOLS at step 3), so the predicate is injected
// through the test seam. Every arm below uses stubPrisma, whose read stub THROWS on a harvest read — a fall-through into the
// content arms fails these tests loudly rather than taking `no-harvest-tool-results`.
const K8S_LEG = 'Scale the web tier (protocol: kubernetes-gitops)';
const K8S_HELD = { isHeldCapable: (p: string | null | undefined) => !!p && /kubernetes-gitops|observability-config/.test(p) };
const HELD_ONLY_PKG = ['## Held File Edits', '', '<<<<<<< SEARCH H1', 'replicas: 2', '=======', 'replicas: 3', '>>>>>>> REPLACE', '',
  '## Held File Rollback', '', 'restore H1', ''].join('\n');
// The directive is FENCED here: only a fenced `restore H<n>` is classified as rollback content, so only it is EXCLUDED
// (`held-restore-directive`) — the same rule as the obs lane (test-held-variant-protocol V-8a).
const FENCED_HELD_PKG = HELD_ONLY_PKG.replace('restore H1', '```\nrestore H1\n```');
const MIXED_PKG = [FENCED_HELD_PKG, '## 3. Rollback Plan', '', '```yaml', 'spec:', '  replicas: 2', '  minReadySeconds: 10', '```', '',
  '**Command:**', '```bash', 'git revert <sha>', '```', ''].join('\n');
const TWO_DIRECTIVES_PKG = HELD_ONLY_PKG + 'restore H9\n';

test('K4-1 all held: every rollback directive restores a BASE-held handle and nothing else remains ⇒ restore-is-held-base', async () => {
  const fact = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: K8S_LEG }),
    { taskId: 'a1', deliverable: HELD_ONLY_PKG, heldRollbackHandles: ['H1'] }, K8S_HELD);
  expectEq(fact.reason, 'restore-is-held-base', 'reason: ');
  expectEq(fact.heldRestores, 1, 'heldRestores: ');
  expectEq((fact.rollbackDisposition as Record<string, unknown>).disposition, 'benign');
});

test('K4-2 mixed: a held restore beside a fenced desired-state block + git revert ⇒ lane-not-supported, never adjudicated', async () => {
  if (scopeRestoreLines(MIXED_PKG).lines.length === 0) throw new Error('fixture drift: the mixed package must keep a non-directive line in scope');
  const fact = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: K8S_LEG }),
    { taskId: 'a1', deliverable: MIXED_PKG, heldRollbackHandles: ['H1'] }, K8S_HELD);
  expectEq(fact.reason, 'lane-not-supported', 'reason: ');
  expectEq(fact.lane, 'kubernetes-gitops-protocol', 'lane: ');
  expectEq(fact.heldRestores, 1, 'heldRestores nested (held context exists): ');
  expectEq((fact.excluded as Record<string, number>)['held-restore-directive'], 1, 'held-restore-directive excluded: ');
  expectEq((fact.rollbackDisposition as Record<string, unknown>).disposition, 'benign');
});

test('K4-3 partly unheld: `restore H1` (held) beside `restore H9` (not held) ⇒ lane-not-supported', async () => {
  const fact = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: K8S_LEG }),
    { taskId: 'a1', deliverable: TWO_DIRECTIVES_PKG, heldRollbackHandles: ['H1'] }, K8S_HELD);
  expectEq(fact.reason, 'lane-not-supported', 'reason: ');
  expectEq(fact.heldRestores, 1, 'heldRestores: ');
});

test('K4-4 none: no directive and no held context ⇒ lane-not-supported, BYTE-IDENTICAL to the not-held-capable stamp', async () => {
  const held = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: K8S_LEG }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG, heldRollbackHandles: [] }, K8S_HELD);
  const plain = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: K8S_LEG }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG });
  expectEq(held.reason, 'lane-not-supported', 'reason: ');
  expectEq('heldRestores' in held, false, 'no held context ⇒ no heldRestores key: ');
  expectEq(JSON.stringify(held), JSON.stringify(plain), 'stamp bytes (step 3 must not move a stored k8s Author with no held context): ');
});

// held-terraform step 3 (the join, terraform-iac 1.15.0): K4-5 INVERTED — it pinned terraform as desired-state and NOT held-capable
// through step 2. With the DEFAULT predicate (HELD_CAPABLE_PROTOCOLS, nothing injected) terraform now takes the held-first branch.
test('K4-5 terraform is desired-state AND held-capable (the join): the default predicate takes the held-first branch', async () => {
  const TF_LEG = 'S3 bucket policy (protocol: terraform-iac)';
  const mixed = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: TF_LEG }),
    { taskId: 'a1', deliverable: MIXED_PKG, heldRollbackHandles: ['H1'] });
  expectEq(mixed.reason, 'lane-not-supported', 'mixed reason: ');
  expectEq(mixed.heldRestores, 1, 'terraform now carries the held key (held context exists): ');
  expectEq((mixed.excluded as Record<string, number>)['held-restore-directive'], 1, 'held-restore-directive excluded: ');
  const held = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: TF_LEG }),
    { taskId: 'a1', deliverable: HELD_ONLY_PKG, heldRollbackHandles: ['H1'] });
  expectEq(held.reason, 'restore-is-held-base', 'all-held reason: ');
  const none = await computeRollbackContainmentFact(stubPrisma({ stageId: 's1', legTitle: TF_LEG }),
    { taskId: 'a1', deliverable: PROCEDURAL_PKG, heldRollbackHandles: [] });
  expectEq('heldRestores' in none, false, 'no held context ⇒ no held key (a stored pre-join terraform Author is unmoved): ');
});

test('K4-6 ROLLBACK_FACT_LANES = HELD_CAPABLE_PROTOCOLS ∪ {retired variant token} (the union keeps G3-era legs)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'agents', 'harness', 'context-chainer.ts'), 'utf8');
  if (!/\[\.\.\.HELD_CAPABLE_PROTOCOLS, HELD_VARIANT_PROTOCOL\]/.test(src)) {
    throw new Error('ROLLBACK_FACT_LANES must be derived as the UNION of HELD_CAPABLE_PROTOCOLS and HELD_VARIANT_PROTOCOL');
  }
});

// ── F1 × NET #3 (EF-DL2 commit 1, 2026-09-28): the fence-aware ancestry moves restoreIntent, NOT dispositions ──
// net #3 scopes on `restoreIntent`, which F1 corrects. Replayed over 220 archived Author packages: 87 blocks in
// 22 packages move, ZERO dispositions — 21 of the 22 are terraform, stamped `lane-not-supported` BEFORE
// restoreIntent is read, and the observability package finds 19 of 19 either way. The STAMPED BYTES still move
// (`blocksScanned`/`excluded`), which is why both halves are pinned. Fixtures live beside the dialect-lint ones.
const DL_DIR = path.join(__dirname, 'fixtures', 'dialect-lint');
const readDl = (n: string) => fs.readFileSync(path.join(DL_DIR, n), 'utf8');

test('F1-RC1 (obs Author cmuhn7bmx009ryxcrzmoauxib): 3 restore blocks (was 1), still 19 of 19 found — disposition unchanged', () => {
  const scope = scopeRestoreLines(readDl('ef-dl1-obs-ingress-author-2026-09-26.md'));
  expectEq(scope.blocksScanned.restore, 3, 'restore blocks: ');
  expectEq(scope.excluded['procedural-rollback-block'], 1, 'procedural-rollback-block: ');
  expectEq(scope.excluded['expected-output-in-restore-section'], 1, 'expected-output-in-restore-section: ');
  const check = checkRollbackContainment(scope.lines, readDl('ef-dl1-obs-ingress-harvest-2026-09-26.md'));
  expectEq(check.restoreLinesTotal, 19, 'restore lines: ');
  expectEq(check.restoreLinesFound, 19, 'found: ');
  const d = computeRollbackDisposition({ checked: true, ...check });
  expectEq(`${d.disposition}/${d.reason}`, 'benign/all-restore-lines-found', 'disposition: ');
});

test('F1-RC2 (terraform Author cms123vmf00ewyxv8wd5o7vbu): stamped blocksScanned moves 8 -> 21, disposition stays benign/lane-not-supported', async () => {
  const fact = await computeRollbackContainmentFact(
    stubPrisma({ stageId: 's1', legTitle: 'S3 bucket policy (protocol: terraform-iac)' }),
    { taskId: 'a1', deliverable: readDl('f1-tf-restore-cms123vmf00ewyxv8wd5o7vbu.md') }
  );
  expectEq(fact.reason, 'lane-not-supported', 'reason: ');
  expectEq(JSON.stringify(fact.blocksScanned), JSON.stringify({ restore: 21, total: 21 }), 'blocksScanned: ');
  const d = fact.rollbackDisposition as Record<string, unknown>;
  expectEq(`${d.disposition}/${d.reason}`, 'benign/lane-not-supported', 'disposition: ');
});

test('F1-RC3 (terraform exec cmrmjqmko00fmyxlunmemx4vm): the rollback block hidden by `# Find the commit hash` is now scoped', () => {
  // Lane-independent pure scope — what net #3 WOULD read if the terraform lane ruling ever changed.
  const scope = scopeRestoreLines(readDl('f1-tf-lane3-cmrmjqmko00fmyxlunmemx4vm.md'));
  expectEq(scope.blocksScanned.restore, 6, 'restore blocks: ');
});

// ── E1 (VERBATIM-QUOTE-OMISSION, owner decision 2026-10-13): THE WITNESS IS THE HARVESTER'S RAW TOOL RESULTS ─────────
// Live specimens in scripts/fixtures/quote-fidelity/. Each pair is shown under BOTH witnesses, so the movement is the
// assertion: the transcription (finalResponse) certified a corruption and escalated a correction; the raw does neither.
const QF_DIR = path.join(__dirname, 'fixtures', 'quote-fidelity');
const loadQf = (n: string) => JSON.parse(fs.readFileSync(path.join(QF_DIR, `${n}.json`), 'utf8')) as
  { finalResponse: string; toolCalls: unknown[] };

function e1Prisma(harvest: { finalResponse: string; toolCalls?: unknown } | null) {
  return {
    task: {
      findUnique: async ({ select }: { select?: Record<string, unknown> }) =>
        select && 'stageId' in select ? { stageId: 's1' } : { title: 'OTLP sender restriction (protocol: observability-config)', metadata: {} },
      findMany: async () => [
        { id: 'h1', title: 'Harvest as-deployed config', agentRole: 'infra_state_harvester' },
        { id: 'a1', title: 'Author change package', agentRole: 'config_change_author' },
      ],
    },
    stage: { findUnique: async () => ({ metadata: { harnessTaskId: 'leg1' } }) },
    ...authoritativeReadStub(harvest ? [{ id: 'exec-h1', taskId: 'h1', createdAt: new Date(1_700_000_000_000), result: { taskId: 'h1', ...harvest } }] : []),
  } as unknown as Parameters<typeof computeRollbackContainmentFact>[0];
}
const ACTR = 'proxy_set_header X-Forwarded-For $remote_actr;';
const ADDR = 'proxy_set_header X-Forwarded-For $remote_addr;';

test('E1-1 (2026-10-01, cmuoukung): the old witness CERTIFIED `$remote_actr`; the raw witness names it unmatched → needs-node-c', async () => {
  const a = loadQf('oct01a-author'), h = loadQf('oct01a-harvest');
  const old = checkRollbackContainment(scopeRestoreLines(a.finalResponse).lines, h.finalResponse);
  expectEq(old.missing.length, 0, 'old witness (transcription) missing: ');
  const fact = await computeRollbackContainmentFact(e1Prisma(h), { taskId: 'a1', deliverable: a.finalResponse });
  expectEq(fact.checked, true);
  expectEq(JSON.stringify((fact.missing as Array<{ line: string }>).map((m) => m.line)), JSON.stringify([ACTR]), 'raw witness missing: ');
  // The proposal's prediction (MEASURE-AND-PROPOSAL §4 (e)): 19/19 benign → 18/19 needs-node-c.
  expectEq(`${old.restoreLinesFound}/${old.restoreLinesTotal}`, '19/19', 'old witness: ');
  expectEq(`${fact.restoreLinesFound}/${fact.restoreLinesTotal}`, '18/19', 'raw witness: ');
  const d = fact.rollbackDisposition as Record<string, unknown>;
  expectEq(`${d.disposition}/${d.reason}`, 'needs-node-c/unmatched-restore-lines');
});

test('E1-2 (Phase 4 run 1): the old witness ESCALATED the Author\'s correct `$remote_addr`; the raw witness finds it', async () => {
  const a = loadQf('run1-author'), h = loadQf('run1-harvest');
  const old = checkRollbackContainment(scopeRestoreLines(a.finalResponse).lines, h.finalResponse);
  if (!old.missing.some((m) => m.line === ADDR)) throw new Error('fixture drift: the old witness no longer misses the corrected line');
  const fact = await computeRollbackContainmentFact(e1Prisma(h), { taskId: 'a1', deliverable: a.finalResponse });
  const missing = (fact.missing as Array<{ line: string }>).map((m) => m.line);
  expectEq(missing.includes(ADDR), false, 'corrected line unmatched under the raw witness: ');
  expectEq(missing.length < old.missing.length, true, 'fewer unmatched lines than the old witness: ');
});

test('E1-3: the fact names its witness — the series key for the cut (never time)', async () => {
  const fact = await computeRollbackContainmentFact(e1Prisma(loadQf('oct01a-harvest')), { taskId: 'a1', deliverable: loadQf('oct01a-author').finalResponse });
  const w = fact.witness as Record<string, unknown>;
  expectEq(w.source, 'harvest-raw-tool-results', 'witness.source: ');
  expectEq(typeof w.calls === 'number' && (w.calls as number) > 0, true, 'witness.calls > 0: ');
  expectEq(fact.matching, 'trimmed-exact-line', 'matching rule unchanged: ');
});

test('E1-4: a harvest with NO raw tool results fails CLOSED — the transcription is never a fallback witness', async () => {
  const h = loadQf('oct01a-harvest');
  const fact = await computeRollbackContainmentFact(e1Prisma({ finalResponse: h.finalResponse, toolCalls: [] }), { taskId: 'a1', deliverable: loadQf('oct01a-author').finalResponse });
  expectEq(fact.reason, 'no-harvest-tool-results', 'reason: ');
  const d = fact.rollbackDisposition as Record<string, unknown>;
  expectEq(`${d.disposition}/${d.reason}`, 'blocking/hard-gap');
});

test('E1-5: a line the model was shown in R9-SANITISED form is witnessed (the alternate form), and only for a rewritten call', () => {
  const zw = 'allow 10.99.0.0/27;​';
  const tc = (rewritten: boolean) => [{ tool: 'services', result: { content: [{ type: 'text', text: `server {\n    ${zw}\n}` }] }, rewritten }];
  expectEq(buildRawWitness(tc(true)).lines.has('allow 10.99.0.0/27;'), true, 'rewritten call: ');
  expectEq(buildRawWitness(tc(false)).lines.has('allow 10.99.0.0/27;'), false, 'unrewritten call: ');
});

test('E1-6: a persist-truncated harvest result contributes its preview lines and is COUNTED, never silently whole', () => {
  const big = { truncated: true, originalSize: 99_999, preview: JSON.stringify({ text: 'server {\n    listen 4317;\n}' }).slice(0, -2) + '...', note: 'a platform sentence that is not a witness' };
  const w = buildRawWitness([{ tool: 'services', result: big }]);
  expectEq(w.persistTruncatedCalls, 1, 'truncated calls: ');
  expectEq(w.lines.has('a platform sentence that is not a witness'), false, 'the platform note is not walked: ');
});

// ── CHAINER CARRY (2a-plumbing) ───────────────────────────────────────────────────────────────
// Source-text pins, the same shape test-marker-presence.ts uses for the sibling fact. They assert
// the WIRING PROPERTIES, not the formatting: each one is written so that deleting the behaviour
// fails it, and reformatting does not.

const chainerSrc = fs.readFileSync(
  path.join(__dirname, '..', 'lib/agents/harness/context-chainer.ts'), 'utf-8');

test('CHAIN-1: ChainedContext declares rollbackContainment, so §6 can read a sibling\'s fact', () => {
  if (!/rollbackContainment: Record<string, unknown> \| null;/.test(chainerSrc)) {
    throw new Error('the carried field is not declared on ChainedContext.chainedFrom[]');
  }
});

test('CHAIN-2: the carry is LANE-GUARDED — never a bare pass-through', () => {
  // A bare `rollbackContainment: parsed.rollbackContainment ?? null` would carry the fact into
  // every lane, which is exactly what the 66%-unmatched corpus measurement says not to do.
  if (/rollbackContainment:\s*parsed\.rollbackContainment/.test(chainerSrc)) {
    throw new Error('the carry is an unguarded pass-through — the lane ruling has been bypassed');
  }
  // `, db` since 2026-10-15 (PLATFORM-HELD-BYTES V-0): the guard reads through the chainer's injected client.
  if (!/resolveRollbackLane\(depTask(?:, db)?\)/.test(chainerSrc)) {
    throw new Error('the lane guard is not consulted at the push site');
  }
});

test('CHAIN-3: the lane is NOT read from the predecessor alone — it falls back to the LEG', () => {
  // THE TRAP THIS PINS. An ACTION sibling (a Reviewer\'s own Author — the common case) carries
  // metadata.protocol as a PRESENT-BUT-NULL key, and the resolution ladder treats a present key as
  // authoritative. Asking only the sibling returns null in EVERY lane, which silently disables the
  // carry everywhere while looking wired. The enrichment shipped exactly this bug the same day and
  // it was caught only because a corpus re-measure came back byte-identical.
  const fn = chainerSrc.slice(chainerSrc.indexOf('async function resolveRollbackLane'));
  const body = fn.slice(0, fn.indexOf('\n}'));
  if (!/harnessTaskId/.test(body)) {
    throw new Error('resolveRollbackLane does not fall back to the leg via stage.metadata.harnessTaskId');
  }
  if (!/canonicalProtocolName/.test(body)) {
    throw new Error('the lane compares raw strings — a stamp carries the LONG form and would never match');
  }
});

test('CHAIN-4: out-of-lane is a FIELD OMISSION, not a chain skip — nothing enters notChained', () => {
  // The predecessor is still fully chained; it simply carries no rollback fact. notChained means
  // "this predecessor\'s CONTEXT did not arrive", which would be false here and would make a
  // healthy chain read degraded.
  const pushes = [...chainerSrc.matchAll(/notChained\.push\(\{[^}]*\}/g)].map((m) => m[0]);
  for (const p of pushes) {
    if (/rollback|lane/i.test(p)) {
      throw new Error(`a lane omission is being recorded as a chain skip: ${p}`);
    }
  }
});

test('CHAIN-5: the lane lookups are skipped when there is no fact to carry', () => {
  // Most predecessors are not Authors and stamp nothing. Doing two PK lookups for each of them
  // would be a per-predecessor cost for a field that is null by construction.
  if (!/stampedRollback && \(await resolveRollbackLane/.test(chainerSrc)) {
    throw new Error('the lane resolution is not short-circuited on an absent fact');
  }
});

// ── SCOPE NOTE: the honest-limits statement travels IN the fact ───────────────────────────────

test('SCOPE: the fact carries its own limits, so a consumer cannot over-claim it', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { ROLLBACK_SCOPE_NOTE } = require('../lib/agents/harness/rollback-containment');
  for (const claim of ['TRIMMED EXACT LINE', 'NOTHING about whether the package is COMPLETE', 'OWN harvest']) {
    if (!ROLLBACK_SCOPE_NOTE.includes(claim)) {
      throw new Error(`the scope note must state: ${claim}`);
    }
  }
});

// ── ROLLBACK-NO-AUTHOR-CHILD (2026-12-06): no Author task ⇒ benign with its OWN reason; could-not-check arms stay blocking ──
// Review: cline_docs/reviews/rollback-nac-step2-step5-2026-12-06/ (two panels + audit + blind read).

test('NAC-1: no-author-child ⇒ benign (no-author-child-no-package) — its own reason, never the derivation reason', () => {
  const d = computeRollbackDisposition({ checked: false, reason: 'no-author-child' });
  expectEq(d.disposition, 'benign', 'disposition: ');
  expectEq(d.reason, 'no-author-child-no-package', 'reason: ');
  if (d.reason === 'no-author-child-leg-kind-undecidable' || d.reason === 'no-author-child') {
    throw new Error('must not reuse the derivation reason or the bare hoist reason');
  }
});

test('NAC-2 (negative): the could-not-check arms stay blocking (hard-gap)', () => {
  for (const reason of ['no-author-stamp', 'no-child-stage', 'author-stamp-unparseable', 'enrichment-error',
    'no-harvest-tool-results', 'some-future-reason', undefined]) {
    const d = computeRollbackDisposition({ checked: false, reason });
    expectEq(`${d.disposition} (${d.reason})`, 'blocking (hard-gap)', `${String(reason)}: `);
  }
});

test('NAC-3: the card literal mirrors NO_AUTHOR_CHILD_NO_PACKAGE (plain-JS card, no TS import)', () => {
  const card = fs.readFileSync(path.join(__dirname, '..', 'lib/mcp/server/tools/advanced/lean-card-facts.js'), 'utf8');
  expectEq(NO_AUTHOR_CHILD_NO_PACKAGE, 'no-author-child-no-package', 'constant: ');
  if (!card.includes(`rdp.reason === '${NO_AUTHOR_CHILD_NO_PACKAGE}'`)) throw new Error('card key drifted from the constant');
});

test('NAC-4: §6 render of a NEW stamp — facts only, returns before the Disposition and Scope lines', () => {
  const lines: string[] = renderRollbackContainmentForPrompt({ checked: false, reason: 'no-author-child',
    rollbackDisposition: computeRollbackDisposition({ checked: false, reason: 'no-author-child' }) }) ?? [];
  const text = lines.join('\n');
  expectEq(lines.length, 2, 'line count: ');
  for (const must of ['No Author child was found in this leg\'s stage, so no package was read', 'carried by the leg\'s `containmentDisposition`']) {
    if (!text.includes(must)) throw new Error(`missing: ${must}`);
  }
  for (const never of ['fails closed', 'Disposition:', 'Scope:', 'benign', 'blocking']) {
    if (text.includes(never)) throw new Error(`must not contain: ${never}`);
  }
});

test('NAC-5: §6 render of a STORED stamp (blocking hard-gap) is byte-identical to the pre-change render', () => {
  const lines: string[] = renderRollbackContainmentForPrompt({ checked: false, reason: 'no-author-child',
    rollbackDisposition: { disposition: 'blocking', reason: 'hard-gap' } }) ?? [];
  expectEq(lines.length, 4, 'line count: ');
  if (!lines[1].includes('fails closed') || !lines[2].includes('Disposition: `blocking` (`hard-gap`)')) {
    throw new Error('stored stamps must keep the old rendering: ' + lines.join(' | '));
  }
});

// The async ARM-* tests resolve here. Without this await the process exits reporting only the
// synchronous results — a suite that silently drops a third of its assertions.
void Promise.all(pending).then(() => {
  console.log(`\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`Passed: ${passed}   Failed: ${failed}`);
  if (failed > 0) {
    console.log('\n❌ rollback-containment fixtures FAILED');
    process.exit(1);
  }
  console.log('\n✅ rollback-containment fixtures PASSED');
});
