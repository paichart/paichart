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
 *   - `placeProgramApplyGuideSection` — the PURE render half, called by the terminal persist
 *     (execution-terminal-persist.ts) BEFORE R10, from the stamp alone. No query inside the terminal transaction.
 *     Since 2026-12-07 (APPLY-GUIDE-FIRST) it PLACES the section at the top of the report (after the verdict banner and the
 *     H1 title) — it was appended at the end; on a program root the reviewer-warnings section now goes LAST instead.
 *     Step 2 names the change leg's Author task from the leg's stored `reportMdSource` (APPLY-GUIDE-NAMES-AUTHOR); step 4's
 *     "delete any object the change added" is printed for kubernetes-gitops legs only.
 *
 * PROTOCOL 10: facts only. The section never says a change is approved, safe, tested, correct or ready. The word
 * "released" is printed for a gate ONLY when a stored COMPLETED activity names who completed the gate task and when
 * ("released by <name> at <time>"); every other gate prints its stored status and "no release recorded". The program's
 * own quality-gate outcome is transcribed only when it is NOT `approved` (the verdict banner at the top already says so).
 *
 * WHO READS IT: no agent. The section is placed in the ROOT's report.md at the root's own terminal persist, after
 * the producer's report (a different artifact) has been read by the root; nothing runs after a program root.
 *
 * NEVER THROWS INTO THE SAVE: the compute's failure is the registry's `errorFact()` (checked:false); the render returns
 * the report unchanged on any fact it cannot read, and the caller wraps it in a try/catch that logs and omits.
 */

import { isValueLegTask } from './value-leg-containment-enrichment';
import { resolveTaskProtocol } from './program-protocol';

// v2 (APPLY-GUIDE-FIRST + APPLY-GUIDE-NAMES-AUTHOR, 2026-12-07): every leg carries `reportSource` (null or the leg report's
// stored source), so a v1 stamp (no key) and a v2 leg with no recorded source (null) never read alike.
export const APPLY_GUIDE_VERSION = 2;
/** The one role whose output is "the Author's package" (held-edit-step.ts HELD_EDIT_AUTHOR_ROLE; repeated here so the pure render
 *  module does not import the persist's step). */
export const APPLY_GUIDE_AUTHOR_ROLE = 'config_change_author';
/** The leg protocol whose rollback must also delete an object the change ADDED (restoring a Git file does not remove it unless the
 *  reconciler prunes — K8S-ROLLBACK-ADDED-OBJECT, checked on a lab cluster 2026-12-06). Every other protocol's undo points at the
 *  leg report's own rollback (terraform: restoring the file and applying destroys what the change added; a manual delete would
 *  fight state). */
export const APPLY_GUIDE_DELETE_ADDED_PROTOCOLS: ReadonlySet<string> = new Set(['kubernetes-gitops-protocol']);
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
  /** v2: where the leg's report.md came from — its stored `reportMdSource` (mode `upstream` with a `sourceTaskId`), plus the role
   *  of that task's authoritative execution and what the platform changed around the copied text. null ⇔ no upstream source
   *  recorded (no selectable execution, a self-composed report, or none stored). */
  reportSource: ApplyGuideReportSource | null;
}
export interface ApplyGuideReportSource {
  taskId: string;
  /** The source task's authoritative execution's `config.agentRole` (else its template's `defaultRole`); null ⇔ unreadable. */
  role: string | null;
  /** `reportMdSource.extractFailureReason`: the leg report is an error header, not the source's text. */
  extractFailureReason: string | null;
  /** `reportMdSource.preambleStripped`: characters before the package that the extraction removed. */
  preambleStripped: number | null;
  /** Platform text in the leg report besides the copied source, by name, in the persist's order: `not-released-banner` (the
   *  leg's report.md opens with the verdict banner), then each `reportMdSource.*Appended` key with a count > 0 or true. */
  platformAdded: string[];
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
  /** The leg's authoritative execution, its stamped `editApplication` and `reportMdSource` (raw jsonb values; null when absent),
   *  and whether that execution's report.md opens with the verdict banner. */
  legEdit(legTaskId: string): Promise<{ executionId: string | null; editApplication: unknown; reportMdSource?: unknown; reportBanner?: boolean }>;
  /** The role of a task's authoritative execution (`config.agentRole`, else its template's `defaultRole`); null when none. */
  taskRole(taskId: string): Promise<string | null>;
  /** The BASE held-file refs written by one Author execution. */
  heldBaseRefs(authorExecutionId: string, cap: number): Promise<Array<{ path: string; target: string; sourceRevision: string | null }>>;
  /** COMPLETED activities on the gate tasks, newest first. `name` is the user's display name (null when unset). */
  gateCompletions(gateTaskIds: string[], cap: number): Promise<Array<{ taskId: string; at: Date; userId: string; name: string | null }>>;
}

function str(v: unknown): string | null { return typeof v === 'string' && v.length > 0 ? v : null; }

/** The `reportMdSource` keys that record a platform section appended to a leg report, in the terminal persist's order. */
export const APPLY_GUIDE_APPENDED_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['reviewerWarningsAppended', 'reviewer-warnings'],
  ['applyBlockPlaceholderAppended', 'apply-block-placeholder'],
  ['heldEditOutcomeAppended', 'held-edit-outcome'],
  ['applyGuideAppended', 'apply-guide'],
];

/** The upstream source of a leg report, or null. Reads ONLY the stored `reportMdSource` (+ the banner flag); the role is read
 *  separately because it is a second query. */
export function reportSourceOf(rms: unknown, banner: boolean): Omit<ApplyGuideReportSource, 'role'> | null {
  const r = rms && typeof rms === 'object' ? (rms as Record<string, unknown>) : null;
  if (!r || r.mode !== 'upstream') return null;
  const taskId = str(r.sourceTaskId);
  if (!taskId) return null;
  const platformAdded: string[] = banner ? ['not-released-banner'] : [];
  for (const [k, name] of APPLY_GUIDE_APPENDED_KEYS) {
    const v = r[k];
    if (v === true || (typeof v === 'number' && v > 0)) platformAdded.push(name);
  }
  return {
    taskId,
    extractFailureReason: str(r.extractFailureReason),
    preambleStripped: typeof r.preambleStripped === 'number' && r.preambleStripped > 0 ? r.preambleStripped : null,
    platformAdded,
  };
}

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
    const { executionId, editApplication, reportMdSource, reportBanner } = await reader.legEdit(c.id);
    const authorEx = str((editApplication as Record<string, unknown> | null)?.authorExecutionId);
    const refs = authorEx ? await reader.heldBaseRefs(authorEx, APPLY_GUIDE_REF_CAP) : [];
    const src = reportSourceOf(reportMdSource, reportBanner === true);
    const reportSource: ApplyGuideReportSource | null = src
      ? { taskId: src.taskId, role: await reader.taskRole(src.taskId), extractFailureReason: src.extractFailureReason,
        preambleStripped: src.preambleStripped, platformAdded: src.platformAdded }
      : null;
    legs.push({
      taskId: c.id, title: c.title, status: c.status,
      // The platform's one value-leg predicate: the stamped protocol, else the title's `(protocol: …)` (an unstamped leg).
      kind: isValueLegTask({ title: c.title, metadata: c.protocol !== null ? { protocol: c.protocol } : {} }) ? 'value' : 'change',
      protocol: c.protocol, executionId,
      edit: reduceEdit(editApplication, refs),
      reportSource,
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
      if (!executionId) return { executionId: null, editApplication: null, reportMdSource: null, reportBanner: false };
      // A PIPELINE leg writes pipeline-index.json, never result.json (as the reviewerWarnings program arm reads it).
      const rows = await prisma.$queryRaw<Array<{ v: string | null; s: string | null }>>`
        SELECT (content::jsonb)->>'editApplication' AS v, (content::jsonb)->>'reportMdSource' AS s FROM agent_artifacts
        WHERE name = 'pipeline-index.json' AND content LIKE '{%'
          AND "executionId" = ${executionId}
        ORDER BY "createdAt" DESC LIMIT 1`;
      const parse = (x: string | null | undefined): unknown => {
        if (!x) return null;
        try { return JSON.parse(x); } catch { return null; }
      };
      // The verdict banner (execution-terminal-persist.ts) is the report's first bytes when present: a prefix test, no body read.
      // starts_with + an explicit ::text — `left(content, $n)` fails (Prisma binds a JS number as bigint; there is no
      // left(text, bigint)), which the 2026-12-07 nets replay caught as 98 errored statements.
      const md = await prisma.$queryRaw<Array<{ b: boolean }>>`
        SELECT starts_with(content, ${APPLY_GUIDE_BANNER_PREFIX}::text) AS b FROM agent_artifacts
        WHERE name = 'report.md' AND "executionId" = ${executionId}
        ORDER BY "createdAt" DESC LIMIT 1`;
      return { executionId, editApplication: parse(rows[0]?.v), reportMdSource: parse(rows[0]?.s), reportBanner: md[0]?.b === true };
    },
    async taskRole(taskId) {
      const executionId = await selectExecution(taskId);
      if (!executionId) return null;
      const rows = await prisma.$queryRaw<Array<{ r: string | null }>>`
        SELECT COALESCE(NULLIF(e.config->>'agentRole', ''), t."defaultRole") AS r FROM agent_executions e
        LEFT JOIN agent_templates t ON t.id = e."agentTemplateId"
        WHERE e.id = ${executionId} LIMIT 1`;
      return str(rows[0]?.r);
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

/** The first bytes of the verdict banner the terminal persist prepends to a non-approved report.md. */
export const APPLY_GUIDE_BANNER_PREFIX = '> ⚠ **NOT RELEASED';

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
/** Whether this leg's undo must also delete an object the change added: its stamped protocol, else the title's `(protocol: …)` —
 *  the same ladder as the value-leg typing. Unknown ⇒ false (the leg report's rollback is the instruction). */
export function legDeletesAddedObjects(l: Pick<ApplyGuideLeg, 'title' | 'protocol'>): boolean {
  const p = resolveTaskProtocol({ title: l.title, metadata: l.protocol !== null && l.protocol !== undefined ? { protocol: l.protocol } : {} }).protocol;
  return p !== null && APPLY_GUIDE_DELETE_ADDED_PROTOCOLS.has(p);
}
const DELETE_ADDED_CLAUSE = ', and delete any object the change added (restoring a file does not remove an object the change created)';

/**
 * Step 2's source sentence for one change leg, or '' (today's wording) when the stored record does not say the report came from an
 * Author: no upstream source, a non-Author role, an unreadable role, or a failed extraction. "copied exactly" only when the platform
 * neither removed a preamble nor added text; otherwise each difference is named. Redaction is NOT mentioned: no persist stores a
 * leg report's redaction count (it is only logged), and the guide never states what no record holds.
 */
export function authorSourceSentence(l: Pick<ApplyGuideLeg, 'reportSource'>): string {
  const s = l.reportSource;
  if (!s || typeof s !== 'object' || typeof s.taskId !== 'string' || s.role !== APPLY_GUIDE_AUTHOR_ROLE || s.extractFailureReason) return '';
  const id = code(s.taskId);
  const added = Array.isArray(s.platformAdded) ? s.platformAdded.filter((x) => typeof x === 'string') : [];
  const stripped = typeof s.preambleStripped === 'number' && s.preambleStripped > 0 ? s.preambleStripped : 0;
  if (!added.length && !stripped) return ` Its report is the Author's package, copied exactly (Author task ${id}).`;
  const diffs: string[] = [];
  if (stripped) diffs.push(`the platform removed ${stripped} characters that came before the package`);
  if (added.length) diffs.push(`the platform added its own sections (${added.map((a) => code(a)).join(', ')})`);
  return ` Its report is the Author's package (Author task ${id}); ${diffs.join(', and ')}.`;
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
  else if (changeLegs.length === 1) out.push(`2. **See the change.** Read change leg ${legRef(changeLegs[0])}.${authorSourceSentence(changeLegs[0])} Its edit block is the change; the same report lists the checks to run and the rollback.`);
  else {
    out.push('2. **See the change.** Read each change leg. Its edit block is the change; the same report lists the checks to run and the rollback:');
    for (const l of changeLegs) out.push(`   - ${legRef(l)}${authorSourceSentence(l) ? `.${authorSourceSentence(l)}` : ''}`);
  }

  // 3 — apply; 4 — undo (per change leg, from the held edit the platform recorded)
  const applyLines: string[] = [];
  const undoLines: string[] = [];
  for (const l of changeLegs) {
    const files = appliedFiles(l);
    const name = `"${plainLine(l.title)}"`;
    if (files.length) {
      applyLines.push(`   - Leg ${name}: make its edit to ${files.map(fileAt).join(', ')}, then run the checks its report lists.`);
      // "at the commit above" only when every file printed a commit on its apply line (a held file from a service, e.g. an
      // observability config, has no source revision — found by the 2026-12-07 replay on a 4-leg program).
      const restoreTo = files.every((x) => x.sourceRevision) ? 'to the content at the commit above' : 'to its content before the change';
      undoLines.push(legDeletesAddedObjects(l)
        ? `   - Leg ${name}: restore ${files.map((x) => code(x.path)).join(', ')} ${restoreTo}${DELETE_ADDED_CLAUSE}.`
        : `   - Leg ${name}: restore ${files.map((x) => code(x.path)).join(', ')} ${restoreTo}, then follow the rollback in that leg's report.`);
    } else {
      const state = l.edit ? `held edit state ${code(l.edit.state)}` : 'no held edit recorded';
      applyLines.push(`   - Leg ${name}: the platform holds no applied copy of the file this leg changes (${state}); its report states the change and where it goes. Run the checks its report lists.`);
      undoLines.push(legDeletesAddedObjects(l)
        ? `   - Leg ${name}: follow the rollback in its report, and delete any object the change added.`
        : `   - Leg ${name}: follow the rollback in its report.`);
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

/** The verdict banner block the terminal persist prepends (`> ` lines, then a blank line), when the report opens with it. */
function leadingBannerBlock(reportMd: string): string {
  if (!reportMd.startsWith(APPLY_GUIDE_BANNER_PREFIX)) return '';
  const end = reportMd.indexOf('\n\n');
  return end < 0 ? '' : reportMd.slice(0, end + 2);
}

/**
 * APPLY-GUIDE-FIRST (2026-12-07, owner): the section goes at the TOP of the program report — facts first, the agent narrative
 * second. Placement, in order: the verdict banner stays the first thing (it is the platform's own NOT RELEASED fact and must not be
 * pushed down); then, if the next line is an ATX H1 (`# …`), the section follows that line; else it opens the report. A horizontal
 * rule separates it from the narrative. The narrative's bytes are untouched (an open fence at its end stays its own; nothing is
 * appended after it here).
 * @returns the report with the section placed, and whether it was. Unchanged ⇔ placed:false.
 */
export function placeProgramApplyGuideSection(
  reportMd: string,
  fact: unknown,
  opts: { qualityGateOutcome?: unknown } = {},
): { content: string; placed: boolean; afterH1: boolean } {
  const body = renderProgramApplyGuide(fact, opts);
  if (!body) return { content: reportMd, placed: false, afterH1: false };
  const banner = leadingBannerBlock(reportMd);
  const rest = reportMd.slice(banner.length);
  const nl = rest.indexOf('\n');
  const first = nl < 0 ? rest : rest.slice(0, nl);
  if (/^# \S/.test(first)) {
    const after = (nl < 0 ? '' : rest.slice(nl + 1)).replace(/^\n+/, '');
    return { content: `${banner}${first}\n\n${body}\n\n---\n\n${after}`, placed: true, afterH1: true };
  }
  return { content: `${banner}${body}\n\n---\n\n${rest.replace(/^\n+/, '')}`, placed: true, afterH1: false };
}
