/**
 * DISPOSITIONS-AT-SOURCE offline replay ($0, read-only): bind → records → evaluate over stored Acquirer result.json files.
 * Data files stay outside git. Usage:
 *   npx ts-node -r tsconfig-paths/register scripts/replay-dispositions.ts --spec <spec.json> --allow id=name,… <result.json>…
 */
import { readFileSync } from 'fs';
import { computeReportDispositionsFact } from '../lib/agents/harness/report-dispositions';
import { decideDispositionSnapshot } from '../lib/agents/harness/disposition-rules';

const args = process.argv.slice(2);
const at = (k: string) => { const i = args.indexOf(k); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const specPath = at('--spec');
const allowArg = at('--allow');
if (!specPath || !allowArg) { console.error('need --spec and --allow'); process.exit(2); }
// Through the SHIPPING net function (audit G4: the replay no longer bypasses computeReportDispositionsFact).
const specText = readFileSync(specPath, 'utf8');
const allowPairs = allowArg.split(',').map((p) => p.split('=') as [string, string]);
const cap = decideDispositionSnapshot('replay', `DISPOSITION SPEC (replay):\n\`\`\`json\n${specText.trim()}\n\`\`\``,
  (names) => allowPairs.filter(([, n]) => names.includes(n)).map(([id, name]) => ({ id, name, status: 'ACTIVE', ownerless: true })),
  () => true, new Date().toISOString());
if (!cap || !('snapshot' in cap)) { console.error('spec not usable:', cap && 'refuse' in cap ? cap.refuse : 'absent'); process.exit(2); }
for (const f of args) {
  const t = readFileSync(f, 'utf8');
  const rj = JSON.parse(t.slice(t.indexOf('{')));
  const fact = computeReportDispositionsFact({ dispositionSpecSnapshot: cap.snapshot }, rj.toolCalls) as unknown as {
    state: string; reason?: string; boundCalls: number; refusedCalls: Record<string, number>; outcomes: Array<{ subject: string; state: string; ruleId?: string; reason?: string }> };
  const head = `${f.split('/').pop()}: bound ${fact.boundCalls}, refused ${JSON.stringify(fact.refusedCalls)}`;
  if (fact.state !== 'computed') { console.log(`${head} ⇒ NOT COMPUTED ${fact.reason}`); continue; }
  console.log(`${head} ⇒ ${fact.outcomes.map((o) => `${o.subject}=${o.state === 'matched' ? o.ruleId : `not-computed(${o.reason})`}`).join(' ')}`);
}
