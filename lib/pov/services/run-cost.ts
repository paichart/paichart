/**
 * What a project's agent runs cost, by program (owner, 2026-12-30: the "Progress & cost" page).
 *
 * Cost is derived here from stored token facts and the time-versioned price table, never stored (`costForExecution`, the function the admin view and
 * `report:run-cost` use). It is an estimate: list prices, not the bill. Nothing is guessed: a run without token facts, or on a model with no
 * price, is counted and reported as not included.
 *
 * Which program a task belongs to is decided by OWNERSHIP (a pipeline's `metadata.pipelineStageId` is the stage its tasks are in), never by a name.
 */
import type { RunState } from './run-reports';
import { costForExecution } from '@/lib/services/llm/model-pricing';

export interface CostTask { id: string; title: string; type: string; status: string; stageId: string | null; agentRole: string | null; ownsStageId: string | null; releasable: string | null; outcome: string | null }
export interface CostRun { taskId: string; model: string | null; start: Date | null; end: Date | null; created: Date; status: string; input: number | null; output: number | null; cacheRead: number | null; cacheWrite: number | null }
/** Totals kept for runs whose own rows were cleaned up. They say which project and model, not which program. */
export interface CostPast { model: string; day: Date; runs: number; input: number; output: number; cacheRead: number; cacheWrite: number }

export interface CostLine { label: string; costUsd: number; tokensRead: number; tokensWritten: number; runs: number; /** Every model that ran, as recorded on the run. */ models: string[]; lines?: CostLine[] }
export type CostResultWord = 'released' | 'not-released' | 'approved' | 'needs-revision' | 'running' | 'unfinished';
export interface CostProgram extends CostLine { taskId: string; kind: 'program' | 'pipeline'; result: CostResultWord; startedAt: string | null; endedAt: string | null; elapsedMs: number | null; agentMs: number; lines: CostLine[] }
export interface RunCost {
  costUsd: number; tokensRead: number; tokensWritten: number; runs: number;
  releasedChanges: number;
  /** All program spend, refused runs included, over the released ones. Null when nothing released, or when past spend cannot be matched to a program. */
  costPerReleasedUsd: number | null;
  programs: CostProgram[];
  /** Agent runs that belong to no pipeline. */
  other: CostLine | null;
  /** Spend whose details were cleaned up. */
  past: CostLine | null;
  /** Runs left out of every number above. */
  notIncluded: { noTokenFacts: number; noPrice: number };
}

const AT_LEG: Record<string, string> = {
  infra_state_harvester: 'Reading the current state', infra_change_architect: 'Designing the change', config_change_author: 'Writing the package', change_reviewer: 'Reviewing it',
  derivation_architect: 'Working out the value',
};
const AT_PROGRAM: Record<string, string> = { program_architect: 'Planning', program_report_composer: 'Program report', change_reviewer: 'Final review' };
const words = (role: string) => { const s = role.replace(/_/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
const plainTitle = (t: string) => t.replace(/\s*\(protocol:[^)]*\)\s*$/i, '').trim();
const empty = (label: string): CostLine => ({ label, costUsd: 0, tokensRead: 0, tokensWritten: 0, runs: 0, models: [] });
const add = (to: CostLine, x: { costUsd: number; tokensRead: number; tokensWritten: number; runs: number; model: string }) => { to.costUsd += x.costUsd; to.tokensRead += x.tokensRead; to.tokensWritten += x.tokensWritten; to.runs += x.runs; if (!to.models.includes(x.model)) to.models.push(x.model); };
const isActive = (status: string) => status === 'RUNNING' || status === 'PENDING' || status === 'READY';
const byCost = (a: CostLine, b: CostLine) => b.costUsd - a.costUsd;

export function buildRunCost(tasks: CostTask[], runs: CostRun[], past: CostPast[], ended: Map<string, RunState> = new Map()): RunCost {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ownerOfStage = new Map<string, CostTask>(); for (const t of tasks) if (t.type === 'PIPELINE' && t.ownsStageId && !ownerOfStage.has(t.ownsStageId)) ownerOfStage.set(t.ownsStageId, t);
  /** Root first, the task last. A loop in the data ends the walk. */
  const chain = (t: CostTask): CostTask[] => { const out = [t]; for (let o = t.stageId ? ownerOfStage.get(t.stageId) : undefined; o && !out.includes(o); o = o.stageId ? ownerOfStage.get(o.stageId) : undefined) out.unshift(o); return out; };

  const total = empty('total'); const other = empty('Other agent runs'); const notIncluded = { noTokenFacts: 0, noPrice: 0 };
  const found = new Map<string, { program: CostProgram; lines: Map<string, CostLine>; legs: Map<string, { line: CostLine; lines: Map<string, CostLine> }>; active: boolean; start: number; end: number }>();
  const lineIn = (m: Map<string, CostLine>, label: string) => { let l = m.get(label); if (!l) m.set(label, (l = empty(label))); return l; };

  for (const r of runs) {
    const task = byId.get(r.taskId); if (!task) continue;
    const path = chain(task); const root = path[0]; let g = root.type === 'PIPELINE' ? found.get(root.id) : undefined;
    if (root.type === 'PIPELINE' && !g) {
      const kind = root.releasable !== null || path.length > 2 || tasks.some((t) => t.agentRole === 'program_architect' && t.stageId !== null && t.stageId === root.ownsStageId) ? 'program' as const : 'pipeline' as const;
      g = { program: { ...empty(plainTitle(root.title)), taskId: root.id, kind, result: 'unfinished', startedAt: null, endedAt: null, elapsedMs: null, agentMs: 0, lines: [] }, lines: new Map(), legs: new Map(), active: false, start: Infinity, end: -Infinity };
      found.set(root.id, g);
    }
    if (g) {
      if (isActive(r.status)) g.active = true;
      if (r.start) { g.start = Math.min(g.start, r.start.getTime()); if (r.end) { g.end = Math.max(g.end, r.end.getTime()); g.program.agentMs += Math.max(0, r.end.getTime() - r.start.getTime()); } }
    }
    if (isActive(r.status)) continue;   // its token facts are written when it ends
    if (r.input === null && r.output === null) { notIncluded.noTokenFacts++; continue; }
    const t = { inputTokens: r.input ?? 0, outputTokens: r.output ?? 0, cacheReadTokens: r.cacheRead ?? 0, cacheCreationTokens: r.cacheWrite ?? 0 };
    const priced = costForExecution(t, r.model, r.start ?? r.created); if (priced.costUsd == null) { notIncluded.noPrice++; continue; }
    const x = { costUsd: priced.costUsd, tokensRead: t.inputTokens + t.cacheReadTokens + t.cacheCreationTokens, tokensWritten: t.outputTokens, runs: 1, model: r.model ?? 'unknown' };
    add(total, x); if (!g) { add(other, x); continue; }
    add(g.program, x); const role = task.agentRole ?? '';
    // A leg is a pipeline inside the program; a single pipeline's own tasks take the same words as a leg's.
    const leg = path.length > 1 && path[1].type === 'PIPELINE' ? path[1] : null;
    if (leg) {
      let l = g.legs.get(leg.id); if (!l) g.legs.set(leg.id, (l = { line: empty(plainTitle(leg.title)), lines: new Map() }));
      add(l.line, x); add(lineIn(l.lines, task.id === leg.id ? 'Coordinating the step' : AT_LEG[role] ?? (role ? words(role) : plainTitle(task.title))), x);
    } else {
      const label = task.id === root.id ? `Coordinating the ${g.program.kind}` : (g.program.kind === 'program' ? AT_PROGRAM : AT_LEG)[role] ?? (role ? words(role) : plainTitle(task.title));
      add(lineIn(g.lines, label), x);
    }
  }

  const programs = [...found.values()].map(({ program: p, lines, legs, active, start, end }) => {
    const root = byId.get(p.taskId)!;
    p.result = active ? 'running' : root.releasable === 'true' ? 'released' : root.releasable === 'false' ? 'not-released' : root.outcome === 'approved' ? 'approved' : root.outcome ? 'needs-revision' : 'unfinished';
    // The Reports box may know more than the program's own word (a step ran again after the release). The two must not disagree.
    if (p.result === 'released' && ended.has(p.taskId) && ended.get(p.taskId) !== 'released') p.result = ended.get(p.taskId) === 'unfinished' ? 'unfinished' : 'not-released';
    if (Number.isFinite(start)) p.startedAt = new Date(start).toISOString();
    if (!active && Number.isFinite(end)) { p.endedAt = new Date(end).toISOString(); p.elapsedMs = end - start; }
    p.lines = [...[...legs.values()].map((l) => ({ ...l.line, lines: [...l.lines.values()].sort(byCost) })), ...lines.values()].sort(byCost);
    return p;
  }).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));

  const old = empty('Older runs (details no longer kept)');
  for (const d of past) {
    const t = { inputTokens: d.input, outputTokens: d.output, cacheReadTokens: d.cacheRead, cacheCreationTokens: d.cacheWrite }; const priced = costForExecution(t, d.model, d.day);
    if (priced.costUsd == null) { notIncluded.noPrice += d.runs; continue; }
    add(old, { costUsd: priced.costUsd, tokensRead: d.input + d.cacheRead + d.cacheWrite, tokensWritten: d.output, runs: d.runs, model: d.model });
  }
  total.costUsd += old.costUsd; total.tokensRead += old.tokensRead; total.tokensWritten += old.tokensWritten; total.runs += old.runs;

  const releasedChanges = programs.filter((p) => p.result === 'released').length;
  const programSpend = programs.filter((p) => p.kind === 'program').reduce((s, p) => s + p.costUsd, 0);
  return {
    costUsd: total.costUsd, tokensRead: total.tokensRead, tokensWritten: total.tokensWritten, runs: total.runs, releasedChanges,
    costPerReleasedUsd: releasedChanges > 0 && old.runs === 0 ? programSpend / releasedChanges : null,
    programs, other: other.runs ? other : null, past: old.runs ? old : null, notIncluded,
  };
}
