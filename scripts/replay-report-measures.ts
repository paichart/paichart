/**
 * replay-report-measures — run the SHIPPING report-measures computation (report-measures-enrichment.ts, the function
 * stampExecutionNets calls) over stored tasks, read-only. Plan A (2026-12-09).
 *
 * What it proves, per replayed task:
 *   - POPULATION: which tasks WOULD get a `report-measures.json` row. Every hit must be an artifact-synthesis execution; a
 *     change-leg or program task that gets a record is a failure (exit 1). This is the "no change-leg execution gains an
 *     artifact row" check: the persist writes the artifact exactly when this function returns non-null.
 *   - WHAT it would record, summarised as counts (brief sha256 per root, outcomes, derived-claim counts, verdicts, the
 *     Acquirer-paired quoteFidelity reason against the registry stamp's).
 *
 * Point it at the nets-replay SCRATCH database (an offline snapshot of production, scripts/replay-nets-byte-identity.sh
 * --snapshot), never at production:
 *   DATABASE_URL=<scratch nets_replay_<id> url> npx ts-node -r tsconfig-paths/register scripts/replay-report-measures.ts \
 *       --ids <ids.txt> [--detail <file outside git>] [--expect-brief <rootId>=<sha256>]...
 * The detail file holds claim fragments from private reports: write it to the session scratchpad only.
 */
import * as fs from 'fs';
import { PrismaClient } from '@prisma/client';
import { computeReportMeasures } from '../lib/agents/harness/report-measures-enrichment';
import { reportMeasuresPoint } from '../lib/agents/harness/report-measures';

function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((a, i) => { if (a === `--${name}`) out.push(process.argv[i + 1]); });
  return out;
}
const idsFile = args('ids')[0];
if (!idsFile) { console.error('usage: --ids <file> [--detail <file>] [--expect-brief id=sha]'); process.exit(2); }
const detailFile = args('detail')[0];
const expectBrief = new Map(args('expect-brief').map((s) => s.split('=') as [string, string]));

async function main() {
  const prisma = new PrismaClient();
  const ids = fs.readFileSync(idsFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
  const pop: Record<string, number> = {};
  const outside: string[] = [];
  const detail: unknown[] = [];
  let records = 0; let errors = 0;
  const briefFail: string[] = [];
  for (const id of ids) {
    const task = await prisma.task.findUnique({ where: { id }, select: { id: true, type: true, metadata: true, agentRole: true, stageId: true } });
    if (!task) continue;
    const point = reportMeasuresPoint(task, task.agentRole);
    // The owning protocol: the task's own (a root) or its stage owner's (a leaf).
    let protocol: string | null = (task.metadata as Record<string, unknown> | null)?.protocol as string ?? null;
    if (task.type !== 'PIPELINE' && task.stageId) {
      const owner = await prisma.task.findFirst({ where: { metadata: { path: ['pipelineStageId'], equals: task.stageId } }, select: { metadata: true } });
      protocol = (owner?.metadata as Record<string, unknown> | null)?.protocol as string ?? null;
    }
    const key = `${point ?? 'none'}|${protocol ?? 'no-protocol'}`;
    pop[key] = (pop[key] ?? 0) + 1;
    if (!point) continue;
    if (protocol !== 'artifact-synthesis-protocol') outside.push(`${id} ${task.type} ${task.agentRole} ${protocol}`);
    const exec = await prisma.agentExecution.findFirst({ where: { taskId: id, status: 'SUCCESS', supersededById: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    if (!exec) continue;
    const art = await prisma.agentArtifact.findFirst({ where: { executionId: exec.id, name: { in: ['result.json', 'pipeline-index.json'] } }, select: { content: true } });
    let resultJson: Record<string, unknown> = {};
    try { resultJson = art?.content ? JSON.parse(art.content) : {}; } catch { /* unparseable */ }
    const m = await computeReportMeasures(prisma as never, {
      task: { id, type: task.type, metadata: task.metadata }, agentRole: task.agentRole, executionId: exec.id, resultJson,
      finalResponse: typeof resultJson.finalResponse === 'string' ? resultJson.finalResponse : null,
    });
    if (!m) continue;
    records++;
    if (m.error) errors++;
    const ri = m.runIdentity as Record<string, unknown> | undefined;
    if (ri && expectBrief.has(id) && expectBrief.get(id) !== ri.briefSha256) briefFail.push(`${id} ${String(ri.briefSha256)}`);
    detail.push(m);
  }
  console.log('population (point|owning protocol → tasks):');
  for (const [k, v] of Object.entries(pop).sort()) console.log(`  ${k}: ${v}`);
  console.log(`records computed: ${records} (errors ${errors})`);
  const summary = (detail as Array<Record<string, any>>).map((m) => {
    if (m.runIdentity) return `${m.taskId} root brief=${String(m.runIdentity.briefSha256).slice(0, 12)} first=${m.runIdentity.firstOutcome} final=${m.runIdentity.finalOutcome}`;
    if (m.publicationReviewerVerdict) return `${m.taskId} publication_reviewer ${JSON.stringify({ t: m.publicationReviewerVerdict.transcribed, a: m.publicationReviewerVerdict.approved, b: m.publicationReviewerVerdict.blockingCount, r: m.publicationReviewerVerdict.reason })}`;
    const qf = m.quoteFidelityAcquirer ? ` qfAcq=${m.quoteFidelityAcquirer.fact?.reason ?? m.quoteFidelityAcquirer.reason} (registry ${m.quoteFidelityAcquirer.registryStampReason})` : '';
    const rn = m.reportNumbers ? ` rn=${JSON.stringify(m.reportNumbers.counts ? { n: m.reportNumbers.counts.numbers, cited: m.reportNumbers.counts.cited, match: m.reportNumbers.counts.citedMatch, mismatch: m.reportNumbers.counts.citedMismatch, unknown: m.reportNumbers.counts.citedUnknownField, uncited: m.reportNumbers.counts.uncited } : m.reportNumbers.reason)}` : '';
    return `${m.taskId} ${m.role} dc=${JSON.stringify(m.derivedClaims?.counts ?? m.derivedClaims?.reason)}${rn}${qf}`;
  });
  for (const s of summary) console.log(`  ${s}`);
  if (detailFile) fs.writeFileSync(detailFile, JSON.stringify(detail, null, 2), { mode: 0o600 });
  for (const [id, sha] of expectBrief) if (!(detail as Array<Record<string, any>>).some((m) => m.taskId === id && m.runIdentity?.briefSha256 === sha)) briefFail.push(`${id} expected ${sha.slice(0, 12)} not seen`);
  if (outside.length) { console.log(`FAIL: ${outside.length} record(s) OUTSIDE artifact-synthesis:`); outside.forEach((o) => console.log(`  ${o}`)); }
  if (briefFail.length) { console.log('FAIL: brief sha256 mismatch:'); briefFail.forEach((b) => console.log(`  ${b}`)); }
  await prisma.$disconnect();
  process.exit(outside.length || briefFail.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
