/**
 * programApplyGuide — the platform-written "How to understand and apply this change" section of a PROGRAM report.md
 * (REPORT-HOW-TO-APPLY, owner-reshaped 2026-12-06; design cline_docs/reviews/program-report-fidelity-2026-12-06/
 * DESIGN-pipeline-harness.md §2 "The platform block" and §4; build record BUILD-B-apply-guide.md in the same folder).
 *
 * THE QUESTION: which stored records tell a reader where to look, in which order, to understand and apply a program's
 * change — which leg publishes the value, which leg holds the change, which file the change edits at which commit, and
 * who released each gate and when? Every line is built from a STORED record (task rows, the leg's `editApplication`
 * stamp, the Author's BASE held-file ref, the gate task's COMPLETED activity). Nothing is parsed from prose and nothing
 * an agent wrote is restated: the leg reports are named, never summarised.
 *
 * TWO HALVES, the reviewer-warnings shape (report-warnings-section.ts):
 *   - `computeProgramApplyGuideFact` — the READ half, run PRE-tx by the registry entry `programApplyGuide@leg-synthesize`
 *     (mechanical-nets.ts) on a pov-program ROOT only; every other task is NOT_STAMPED (`not-program-root`). It reads
 *     through an `ApplyGuideReader`, so the replay runner (scripts/replay-program-apply-guide.ts) drives the SAME compute
 *     from a read-only dump.
 *   - `appendProgramApplyGuideSection` — the PURE render half, called by the terminal persist
 *     (execution-terminal-persist.ts) BEFORE R10, from the stamp alone. No query inside the terminal transaction.
 *
 * PROTOCOL 10: facts only. The section never says a change is approved, safe, tested, correct or ready. The word
 * "released" is printed for a gate ONLY when a stored COMPLETED activity names who completed the gate task and when
 * ("released by <name> at <time>"); every other gate prints its stored status and "no release recorded". The program's
 * own quality-gate outcome is transcribed only when it is NOT `approved` (the verdict banner at the top already says so).
 *
 * WHO READS IT: no agent. The section is appended to the ROOT's report.md at the root's own terminal persist, after
 * the producer's report (a different artifact) has been read by the root; nothing runs after a program root.
 *
 * NEVER THROWS INTO THE SAVE: the compute's failure is the registry's `errorFact()` (checked:false); the render returns
 * the report unchanged on any fact it cannot read, and the caller wraps it in a try/catch that logs and omits.
 */

import { isValueLegTask } from './value-leg-containment-enrichment';
import { openFenceOf } from '@/lib/utils/markdown-fence';

export const APPLY_GUIDE_VERSION = 1;
export const APPLY_GUIDE_HEADING = '## How to understand and apply this change';
/** Program-root protocols that get the section — the same closed set as the program reviewer-warnings section. */
export const APPLY_GUIDE_PROTOCOLS: ReadonlySet<string> = new Set(['pov-program-protocol']);
/** Bound on the root stage's children (the stage holds the Architect, legs, gates, Node C and the producer: ~8). */
export const APPLY_GUIDE_STAGE_CAP = 50;
/** Bound on held BASE refs per Author execution and on gate activities read. */
export const APPLY_GUIDE_REF_CAP = 50;
export const APPLY_GUIDE_ACTIVITY_CAP = 200;

// ── Fact shape ──────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ApplyGuideFile { path: string; target: string | null; sourceRevision: string | null }
export interface ApplyGuideLeg {
  taskId: string;
  title: string;
  status: string;
  kind: 'value' | 'change';
  protocol: string | null;
  /** The leg execution read (the chainer's selection); null ⇔ nothing selectable. */
  executionId: string | null;
  /** The leg's hoisted `editApplication` (held legs only), reduced to what the guide prints. null ⇔ none stamped. */
  edit: { state: string; files: ApplyGuideFile[]; authorExecutionId: string | null } | null;
}
export interface ApplyGuideGate {
  taskId: string;
  title: string;
  status: string;
  /** From the gate task's newest COMPLETED activity; both null ⇔ no such activity. */
  releasedBy: string | null;
  releasedAt: string | null;
}
export interface ProgramApplyGuideFact {
  version: number;
  checked: boolean;
  reason: 'built' | 'no-child-stage' | 'no-legs' | 'enrichment-error';
  legs?: ApplyGuideLeg[];
  gates?: ApplyGuideGate[];
  /** The root stage read returned the cap: later children (legs or gates) may be missing. */
  truncated?: true;
}

// ── Read half ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ApplyGuideReader {
  /** The root stage's children, createdAt asc then id asc, at most `cap`. */
  stageTasks(stageId: string, cap: number): Promise<Array<{ id: string; title: string; type: string; status: string; protocol: string | null }>>;
  /** The leg's authoritative execution and its stamped `editApplication` (the raw jsonb value; null when absent). */
  legEdit(legTaskId: string): Promise<{ executionId: string | null; editApplication: unknown }>;
  /** The BASE held-file refs written by one Author execution. */
  heldBaseRefs(authorExecutionId: string, cap: number): Promise<Array<{ path: string; target: string; sourceRevision: string | null }>>;
  /** COMPLETED activities on the gate tasks, newest first. `name` is the user's display name (null when unset). */
  gateCompletions(gateTaskIds: string[], cap: number): Promise<Array<{ taskId: string; at: Date; userId: string; name: string | null }>>;
}

function str(v: unknown): string | null { return typeof v === 'string' && v.length > 0 ? v : null; }

function reduceEdit(raw: unknown, baseRefs: Array<{ path: string; target: string; sourceRevision: string | null }>):
  ApplyGuideLeg['edit'] {
  const ea = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (!ea) return null;
  const state = str(ea.state) ?? 'unknown';
  const files: ApplyGuideFile[] = [];
  for (const f of Array.isArray(ea.files) ? ea.files : []) {
    const p = str((f as Record<string, unknown> | null)?.path);
    if (!p) continue;
    const ref = baseRefs.find((r) => r.path === p) ?? null;
    files.push({ path: p, target: ref?.target ?? null, sourceRevision: ref?.sourceRevision ?? null });
  }
  return { state, files, authorExecutionId: str(ea.authorExecutionId) };
}

/**
 * Build the fact for a program root. `stageId` is the stage the root OWNS (`metadata.pipelineStageId`).
 * Reads: one stage read, one leg read per leg (+ one held-ref read per leg with an Author execution), one activity read.
 */
export async function computeProgramApplyGuideFact(reader: ApplyGuideReader, stageId: unknown): Promise<ProgramApplyGuideFact> {
  if (typeof stageId !== 'string' || !stageId) return { version: APPLY_GUIDE_VERSION, checked: false, reason: 'no-child-stage' };
  const children = await reader.stageTasks(stageId, APPLY_GUIDE_STAGE_CAP);
  const truncated = children.length >= APPLY_GUIDE_STAGE_CAP;
  const legs: ApplyGuideLeg[] = [];
  for (const c of children.filter((t) => t.type === 'PIPELINE')) {
    const { executionId, editApplication } = await reader.legEdit(c.id);
    const authorEx = str((editApplication as Record<string, unknown> | null)?.authorExecutionId);
    const refs = authorEx ? await reader.heldBaseRefs(authorEx, APPLY_GUIDE_REF_CAP) : [];
    legs.push({
      taskId: c.id, title: c.title, status: c.status,
      // The platform's one value-leg predicate: the stamped protocol, else the title's `(protocol: …)` (an unstamped leg).
      kind: isValueLegTask({ title: c.title, metadata: c.protocol !== null ? { protocol: c.protocol } : {} }) ? 'value' : 'change',
      protocol: c.protocol, executionId,
      edit: reduceEdit(editApplication, refs),
    });
  }
  const gateRows = children.filter((t) => t.type === 'APPROVAL');
  const completions = gateRows.length ? await reader.gateCompletions(gateRows.map((g) => g.id), APPLY_GUIDE_ACTIVITY_CAP) : [];
  const gates: ApplyGuideGate[] = gateRows.map((g) => {
    const newest = completions.filter((a) => a.taskId === g.id).sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    return {
      taskId: g.id, title: g.title, status: g.status,
      releasedBy: newest ? (newest.name ?? `user ${newest.userId}`) : null,
      releasedAt: newest ? newest.at.toISOString() : null,
    };
  });
  return {
    version: APPLY_GUIDE_VERSION,
    checked: true,
    reason: legs.length ? 'built' : 'no-legs',
    legs, gates,
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/** The production reader (Prisma). Narrow structural client so the module stays importable without a DATABASE_URL. */
export interface ApplyGuidePrisma {
  task: { findMany(args: unknown): Promise<unknown[]> };
  taskActivity: { findMany(args: unknown): Promise<unknown[]> };
  heldFileRef: { findMany(args: unknown): Promise<unknown[]> };
  agentExecution: unknown;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}

export function prismaApplyGuideReader(
  prisma: ApplyGuidePrisma,
  selectExecution: (taskId: string) => Promise<string | null>,
): ApplyGuideReader {
  return {
    async stageTasks(stageId, cap) {
      // AGGREGATES over the root stage (legs and gates), so it is its own bounded read, never ctx.children() (a SEARCH cap).
      const rows = (await prisma.task.findMany({
        where: { stageId },
        select: { id: true, title: true, type: true, status: true, metadata: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: cap,
      })) as Array<{ id: string; title: string; type: string; status: string; metadata: unknown }>;
      return rows.map((r) => ({
        id: r.id, title: r.title, type: String(r.type), status: String(r.status),
        protocol: str((r.metadata as Record<string, unknown> | null)?.protocol),
      }));
    },
    async legEdit(legTaskId) {
      const executionId = await selectExecution(legTaskId);
      if (!executionId) return { executionId: null, editApplication: null };
      // A PIPELINE leg writes pipeline-index.json, never result.json (as the reviewerWarnings program arm reads it).
      const rows = await prisma.$queryRaw<Array<{ v: string | null }>>`
        SELECT (content::jsonb)->>'editApplication' AS v FROM agent_artifacts
        WHERE name = 'pipeline-index.json' AND content LIKE '{%'
          AND "executionId" = ${executionId}
        ORDER BY "createdAt" DESC LIMIT 1`;
      const v = rows[0]?.v ?? null;
      let editApplication: unknown = null;
      if (v) { try { editApplication = JSON.parse(v); } catch { editApplication = null; } }
      return { executionId, editApplication };
    },
    async heldBaseRefs(authorExecutionId, cap) {
      const rows = (await prisma.heldFileRef.findMany({
        where: { executionId: authorExecutionId, kind: 'BASE' },
        select: { path: true, target: true, sourceRevision: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: cap,
      })) as Array<{ path: string; target: string; sourceRevision: string | null }>;
      return rows;
    },
    async gateCompletions(gateTaskIds, cap) {
      const rows = (await prisma.taskActivity.findMany({
        where: { taskId: { in: gateTaskIds }, action: 'COMPLETED' },
        select: { taskId: true, timestamp: true, userId: true, user: { select: { name: true } } },
        orderBy: [{ timestamp: 'desc' }, { id: 'desc' }],
        take: cap,
      })) as Array<{ taskId: string; timestamp: Date; userId: string; user: { name: string | null } | null }>;
      return rows.map((r) => ({ taskId: r.taskId, at: r.timestamp, userId: r.userId, name: r.user?.name ?? null }));
    },
  };
}

// ── Render half (PURE) ──────────────────────────────────────────────────────────────────────────────────────────────

/** Plain text on one line: control characters and runs of whitespace collapse, markdown that could form a link, an
 *  image, an HTML tag, emphasis or a heading is escaped. Stored titles are user/agent text; the section is plain. */
export function plainLine(s: string): string {
  const one = s.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();
  return one.replace(/[\\`*_[\]<>!#|]/g, (c) => `\\${c}`);
}
/** Text for an inline code span: no backtick, no line break, bounded. */
export function codeText(s: string, max = 300): string {
  const one = s.replace(/[\u0000-\u001f\u007f\u2028\u2029`]/g, ' ').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}
function code(s: string): string { return `\`${codeText(s)}\``; }

/** `github:<owner>:<repo>` ⇒ `<owner>/<repo>`; any other held target is printed as stored. */
export function repoOf(target: string): string {
  const m = /^github:([^:\s]+):([^:\s]+)$/.exec(target);
  return m ? `${m[1]}/${m[2]}` : target;
}
function utc(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}
function legRef(l: ApplyGuideLeg): string {
  return `"${plainLine(l.title)}" (task ${code(l.taskId)}${l.status !== 'COMPLETED' ? `, status ${code(l.status)}` : ''})`;
}
function fileAt(f: ApplyGuideFile): string {
  const where = f.target ? ` in ${code(repoOf(f.target))}` : '';
  const at = f.sourceRevision ? ` at commit ${code(f.sourceRevision)}` : '';
  return `${code(f.path)}${where}${at}`;
}

function isLeg(x: unknown): x is ApplyGuideLeg {
  const l = x as ApplyGuideLeg;
  return !!l && typeof l === 'object' && typeof l.taskId === 'string' && typeof l.title === 'string'
    && typeof l.status === 'string' && (l.kind === 'value' || l.kind === 'change');
}
function isGate(x: unknown): x is ApplyGuideGate {
  const g = x as ApplyGuideGate;
  return !!g && typeof g === 'object' && typeof g.taskId === 'string' && typeof g.title === 'string' && typeof g.status === 'string';
}
function appliedFiles(l: ApplyGuideLeg): ApplyGuideFile[] {
  if (!l.edit || l.edit.state !== 'applied' || !Array.isArray(l.edit.files)) return [];
  return l.edit.files.filter((f) => f && typeof f.path === 'string' && f.path.length > 0);
}

/**
 * Render the section body (no leading rule), or null when the fact cannot carry one (absent, checked:false, no legs,
 * malformed). `qualityGateOutcome` is the program's stored `qualityGate.outcome` (the terminal persist's fresh read).
 */
export function renderProgramApplyGuide(fact: unknown, opts: { qualityGateOutcome?: unknown } = {}): string | null {
  const f = fact && typeof fact === 'object' ? (fact as ProgramApplyGuideFact) : null;
  if (!f || f.checked !== true || !Array.isArray(f.legs)) return null;
  const legs = f.legs.filter(isLeg);
  if (!legs.length) return null;
  const gates = (Array.isArray(f.gates) ? f.gates : []).filter(isGate);
  const valueLegs = legs.filter((l) => l.kind === 'value');
  const changeLegs = legs.filter((l) => l.kind === 'change');

  const out: string[] = [APPLY_GUIDE_HEADING, ''];
  out.push('Written by the platform from stored task records, not by an agent. The leg reports named here hold the change, '
    + 'its checks and its rollback; this section only says where to read them and in which order.');
  const outcome = typeof opts.qualityGateOutcome === 'string' ? opts.qualityGateOutcome : null;
  if (outcome && outcome !== 'approved') out.push('', `The program's stored quality-gate outcome is ${code(outcome)}.`);
  if (f.truncated) out.push('', `The platform read the first ${APPLY_GUIDE_STAGE_CAP} tasks of the program's stage; later legs or gates are not listed.`);
  out.push('');

  // 1 — the value
  if (!valueLegs.length) out.push('1. **Understand the value.** This program has no value leg.');
  else if (valueLegs.length === 1) out.push(`1. **Understand the value.** Read value leg ${legRef(valueLegs[0])}. Its report states the value the other legs use and how it was derived.`);
  else {
    out.push('1. **Understand the value.** Read each value leg. Its report states the value the other legs use and how it was derived:');
    for (const l of valueLegs) out.push(`   - ${legRef(l)}`);
  }

  // 2 — the change
  if (!changeLegs.length) out.push('2. **See the change.** This program has no change leg.');
  else if (changeLegs.length === 1) out.push(`2. **See the change.** Read change leg ${legRef(changeLegs[0])}. Its edit block is the change; the same report lists the checks to run and the rollback.`);
  else {
    out.push('2. **See the change.** Read each change leg. Its edit block is the change; the same report lists the checks to run and the rollback:');
    for (const l of changeLegs) out.push(`   - ${legRef(l)}`);
  }

  // 3 — apply; 4 — undo (per change leg, from the held edit the platform recorded)
  const applyLines: string[] = [];
  const undoLines: string[] = [];
  for (const l of changeLegs) {
    const files = appliedFiles(l);
    const name = `"${plainLine(l.title)}"`;
    if (files.length) {
      applyLines.push(`   - Leg ${name}: make its edit to ${files.map(fileAt).join(', ')}, then run the checks its report lists.`);
      undoLines.push(`   - Leg ${name}: restore ${files.map((x) => code(x.path)).join(', ')} to the content at the commit above, and delete any object the change added (restoring a file does not remove an object the change created).`);
    } else {
      const state = l.edit ? `held edit state ${code(l.edit.state)}` : 'no held edit recorded';
      applyLines.push(`   - Leg ${name}: the platform holds no applied copy of the file this leg changes (${state}); its report states the change and where it goes. Run the checks its report lists.`);
      undoLines.push(`   - Leg ${name}: follow the rollback in its report, and delete any object the change added.`);
    }
  }
  if (!changeLegs.length) {
    out.push('3. **Apply.** No change leg, so there is no edit to apply.');
    out.push('4. **Undo.** No change leg, so there is nothing to undo.');
  } else {
    out.push('3. **Apply.**', ...applyLines);
    out.push('4. **Undo.**', ...undoLines);
  }

  // 5 — what was not tested (a pointer: the premises are leg prose, never parsed here)
  out.push(`5. **What was not tested.** Each leg's report lists the premises it did not test under "UNTESTED premises", where it has any: ${legs.map((l) => `"${plainLine(l.title)}" (task ${code(l.taskId)})`).join('; ')}.`);

  // Gates
  out.push('', '**Gates**', '');
  if (!gates.length) out.push('- This program has no gate task.');
  for (const g of gates) {
    const who = g.releasedBy && g.releasedAt
      ? `released by ${plainLine(g.releasedBy)} at ${utc(g.releasedAt)}`
      : `status ${code(g.status)}, no release recorded`;
    out.push(`- "${plainLine(g.title)}" (task ${code(g.taskId)}): ${who}.`);
  }
  return out.join('\n');
}

/**
 * @returns the report with the section appended (after a rule), and whether it was. Unchanged ⇔ appended:false.
 */
export function appendProgramApplyGuideSection(
  reportMd: string,
  fact: unknown,
  opts: { qualityGateOutcome?: unknown } = {},
): { content: string; appended: boolean } {
  const body = renderProgramApplyGuide(fact, opts);
  if (!body) return { content: reportMd, appended: false };
  const fence = openFenceOf(reportMd);
  const closed = fence !== null ? `${reportMd.trimEnd()}\n${fence}\n` : reportMd;
  return { content: `${closed.trimEnd()}\n\n---\n\n${body}\n`, appended: true };
}
