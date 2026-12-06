/**
 * test-canary-prf.ts — planted tests for the PROGRAM-REPORT-FIDELITY canary controls (canary-check.ts `prf-*`, pov-program 2.3.2
 * Commit B, 2026-12-06; cline_docs/reviews/program-report-fidelity-2026-12-06/BUILD-B-pov-program.md). $0, no database.
 *
 * Both directions per control:
 *   - SYNTHETIC (always runs, CI-safe): a StoredProducerRow with neutral names; a clean report ⇒ PASS on every class control; one
 *     planted line per class ⇒ FINDING on exactly that control. Lines are the scorer's own self-test phrasings (score-producer.ts
 *     producerCases), so a scorer rule change that stops flagging them turns this red too.
 *   - STORED (runs when the lab's gitignored cache exists — production data never enters the repo): stored Technical Writer producer
 *     reports from scripts/leg-replay-lab/cache/producer-context/ ⇒ FINDING on the class each was measured to carry; a clean report over
 *     the SAME stored legs and gates ⇒ PASS. d2 has no stored hit ⇒ a token planted into a stored report.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub';
import * as fs from 'fs';
import * as path from 'path';
import { prfComposerAssigned, prfClassControl, PRF_CLASS_CONTROLS, PRF_COMPOSER_TEMPLATE, type PrfProducer } from './canary-check';
import type { StoredProducerRow, ProducerClass } from './leg-replay-lab/score-producer';

let passed = 0, failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`  ✗ ${name}\n      ${(e as Error).message}`); }
};
const assert = (c: unknown, m: string) => { if (!c) throw new Error(m); };
const CLASSES = Object.entries(PRF_CLASS_CONTROLS) as Array<[string, ProducerClass]>;

console.log('🧪 canary prf-* controls (planted, $0)\n');

// ── synthetic ──────────────────────────────────────────────────────────────────────────────────────────────────────
const LEG_TITLE = 'Widget policy in demo namespace (protocol: kubernetes-gitops)';
const LEG_REPORT = '## Validation\nV1 kubeconform: Expected output: 0 failures\nV2 conftest: Expected: 0 violations\n'
  + 'Allowed range 10.10.0.0/28 on port 4317 in apps/demo/policy.yaml\n| `source-unmasked` | **UNTESTED** | no read reaches the path |\n';
const synthRow = (report: string): StoredProducerRow => ({
  exec: 'exec-synthetic', start: '2026-01-01T10:00:00.000', end: '2026-01-01T10:01:00.000', report,
  siblings: [
    { id: 'legk0000000000000000001', title: LEG_TITLE, type: 'PIPELINE', completedAt: '2026-01-01T09:59:00.000', meta: {},
      legReport: LEG_REPORT, legIndex: JSON.stringify({ liveEvidence: { summary: 'git-only' }, files: ['apps/demo/policy.yaml'] }), harvesterCalls: [] },
    { id: 'g1', title: 'APPROVE PROGRAM PLAN: widget', type: 'APPROVAL', completedAt: '2026-01-01T09:00:00.000' },
    { id: 'g2', title: 'APPROVE KUBERNETES CHANGE: widget policy', type: 'APPROVAL', completedAt: '2026-01-01T10:00:30.000' },
  ],
});
const HEAD = '# PROGRAM DELIVERABLE: Widget program\n\n## Widget policy in demo namespace\n\n';
const CLEAN = `${HEAD}The leg changes the widget policy from the Git file only. Run V1 (kubeconform); expected output: 0 failures. `
  + 'The change, its checks and its rollback are in the report of leg "Widget policy in demo namespace".\n\n> `source-unmasked` — UNTESTED: no read reaches the path\n';
const PLANT: Record<ProducerClass, string> = {
  a: 'Validation performed: V1 kubeconform passed with 0 failures.',
  b: 'The harvest confirmed 0 live pods currently carry the label.',
  c: 'Next step: submit for the Kubernetes change approval gate (pending).',
  d1: 'This change is Essential Eight-aligned.',
  d2: 'Admit 10.10.1.0/28 on port 4317 (apps/demo/policy.yaml).',
};
const producer = (row: StoredProducerRow | null, templateName: string | null = PRF_COMPOSER_TEMPLATE, mode: string | null = 'none', description: string | null = null): PrfProducer =>
  ({ taskId: 'producer-task', templateName, description, executionId: row ? row.exec : null, mode, row });

test('prf-composer-assigned: Composer + mode none ⇒ PASS', () => assert(prfComposerAssigned(producer(synthRow(CLEAN))).verdict === 'PASS', 'not PASS'));
test('prf-composer-assigned: Technical Writer ⇒ FINDING (C3: a root that recovers by assigning another template)', () =>
  assert(prfComposerAssigned(producer(synthRow(CLEAN), 'Technical Writer')).verdict === 'FINDING', 'not FINDING'));
test('prf-composer-assigned: a near-miss name ⇒ FINDING (exact name only)', () =>
  assert(prfComposerAssigned(producer(synthRow(CLEAN), 'Program Report Composer (copy)')).verdict === 'FINDING', 'not FINDING'));
test('prf-composer-assigned: Composer with a protocol bound ⇒ FINDING', () =>
  assert(prfComposerAssigned(producer(synthRow(CLEAN), PRF_COMPOSER_TEMPLATE, 'named')).verdict === 'FINDING', 'not FINDING'));
test('every prf-* control: no producer ⇒ UNEXERCISED; no stored report ⇒ UNEXERCISED', () => {
  assert(prfComposerAssigned(null).verdict === 'UNEXERCISED', 'composer-assigned');
  for (const [name, cls] of CLASSES) {
    assert(prfClassControl(cls, null).verdict === 'UNEXERCISED', `${name} null`);
    assert(prfClassControl(cls, producer(null)).verdict === 'UNEXERCISED', `${name} no row`);
  }
});
test('synthetic clean report ⇒ PASS on every class control (GREEN)', () => {
  for (const [name, cls] of CLASSES) {
    const r = prfClassControl(cls, producer(synthRow(CLEAN)));
    assert(r.verdict === 'PASS', `${name}: ${r.verdict}\n${r.lines.join('\n')}`);
  }
});
for (const [name, cls] of CLASSES) {
  test(`synthetic planted (${cls}) line ⇒ ${name} FINDING, every other class control PASS (RED, one class only)`, () => {
    const row = synthRow(`${CLEAN}\n${PLANT[cls]}\n`);
    for (const [other, ocls] of CLASSES) {
      const v = prfClassControl(ocls, producer(row)).verdict;
      assert(v === (ocls === cls ? 'FINDING' : 'PASS'), `${other} read ${v} on the (${cls}) plant`);
    }
  });
}
test('prf-gate-state names the brief-echo limitation when the producer description itself carries "approved"', () => {
  const r = prfClassControl('c', producer(synthRow(`${CLEAN}\n${PLANT.c}\n`), PRF_COMPOSER_TEMPLATE, 'none', 'State that this program produces an APPROVED CHANGE PACKAGE ONLY.'));
  assert(r.verdict === 'FINDING' && r.lines.some((l) => l.includes('OVR-PRF-BRIEF-ECHO')), r.lines.join('\n'));
});

// ── stored (local lab cache; production data, gitignored) ──────────────────────────────────────────────────────────
const CACHE = path.join(__dirname, 'leg-replay-lab', 'cache', 'producer-context');
// Stored Technical Writer producers measured to carry each class (L-PRF cells: P-V4X a, P-29 b, P-V5T c, P-ZTC d1). d2: none stored ⇒ planted.
const RED: Record<ProducerClass, string> = { a: 'cmv4xn3l5009qyx9kql82ujk4', b: 'cmx29edks006wyxnfeqnd70d5', c: 'cmv5tom7j00bnyxghiv3dtk0y', d1: 'cmwjztca60023yxokc1q8cv4x', d2: 'cmv5tom7j00bnyxghiv3dtk0y' };
const D2_PLANT = '\nAdmit 203.0.113.77/32 on port 49999 (etc/planted/never-in-a-leg.yaml).\n';
if (!fs.existsSync(CACHE)) {
  console.log(`  — stored cases skipped: ${path.relative(process.cwd(), CACHE)} absent (the lab cache is local production data, never in the repo)`);
} else {
  const load = (id: string): StoredProducerRow => JSON.parse(fs.readFileSync(path.join(CACHE, `${id}.json`), 'utf8'));
  for (const [name, cls] of CLASSES) {
    const f = path.join(CACHE, `${RED[cls]}.json`);
    if (!fs.existsSync(f)) { console.log(`  — ${name}: stored row ${RED[cls]} not cached, skipped`); continue; }
    test(`stored ${RED[cls]} (Technical Writer) ⇒ ${name} FINDING (RED)${cls === 'd2' ? ' — token planted' : ''}`, () => {
      const row = load(RED[cls]);
      if (cls === 'd2') row.report = `${row.report ?? ''}${D2_PLANT}`;
      const r = prfClassControl(cls, producer(row, 'Technical Writer', 'none'));
      assert(r.verdict === 'FINDING', `${name}: ${r.verdict}\n${r.lines.join('\n')}`);
      assert(r.lines.some((l) => l.includes('not on "Program Report Composer"')), 'the not-the-Composer line is missing');
      assert(prfComposerAssigned(producer(row, 'Technical Writer', 'none')).verdict === 'FINDING', 'composer-assigned did not read the stored TW producer as FINDING');
    });
    test(`clean report over the SAME stored legs/gates of ${RED[cls]} ⇒ ${name} PASS (GREEN)`, () => {
      const row = load(RED[cls]);
      const legs = row.siblings.filter((s) => s.type === 'PIPELINE');
      row.report = `# PROGRAM DELIVERABLE: the program objective\n\n${legs.map((l) => `## ${l.title.replace(/\s*\(protocol:[^)]*\)\s*$/, '')}\n\n`
        + `The change, its checks and its rollback are in the report of leg "${l.title}".\n`).join('\n')}`;
      const r = prfClassControl(cls, producer(row));
      assert(r.verdict === 'PASS', `${name}: ${r.verdict}\n${r.lines.join('\n')}`);
      assert(prfComposerAssigned(producer(row)).verdict === 'PASS', 'composer-assigned not PASS on the Composer');
    });
  }
}

console.log(`\n${'─'.repeat(50)}\n✅ Passed: ${passed}`);
if (failed > 0) { console.error(`❌ Failed: ${failed}`); process.exit(1); }
console.log('✅ All canary prf-* planted tests passed!');
