/**
 * The files a person needs from a finished run, and what to say in chat about them (owner, 2026-12-30: the "Progress & cost" page).
 *
 * A run leaves many files; a person needs the change packages and the program report. This says which those are, under names that can go on a
 * ticket, and whether they may be used. Pure: `run-reports-load.ts` reads the rows.
 *
 * SAFETY: "released" is said only when the program says so, every step in it is approved, and no step's report is newer than the program's. Anything
 * else is shown as not to be applied. A guess is never made in the other direction.
 */
export interface ReportTask { id: string; title: string; type: string; stageId: string | null; agentRole: string | null; ownsStageId: string | null; protocol: string | null; releasable: string | null; outcome: string | null; sourceTaskId: string | null; created: Date }
/** The newest report.md of a task. */
export interface ReportFile { taskId: string; artifactId: string; created: Date }
/** The newest edit receipt of a task that wrote a package, and the kept copies it names. */
export interface ReceiptRow { taskId: string; executionId: string; content: string }
export interface KeptCopy { id: string; target: string; revision: string | null; lines: number; redacted: number }
export interface Approval { stageId: string | null; name: string; at: Date }

export interface KeptFile { handle: string; path: string; edits: number; linesBefore: number; linesAfter: number; secretsRemoved: number; repo: string | null; revision: string | null; executionId: string }
export interface RunReport { artifactId: string; kind: 'package' | 'value' | 'program' | 'report' | 'plan'; label: string; about: string; fileName: string; keptFiles: KeptFile[] }
export type RunState = 'released' | 'approved' | 'not-released' | 'changed-since' | 'unfinished';
export interface RunReports { taskId: string; title: string; isProgram: boolean; state: RunState; approvedBy: Array<{ name: string; at: string }>; reports: RunReport[]; reviewTaskIds: Array<{ id: string; what: string }>; /** A demo project: its kept files are never given out, so no diff can be asked for. */ demo?: boolean }

export const usable = (s: RunState) => s === 'released' || s === 'approved';

const PROGRAM = 'pov-program-protocol';
const PACKAGE = new Set(['network-provisioning-protocol', 'kubernetes-gitops-protocol', 'terraform-iac-protocol', 'observability-config-protocol',
  'observability-config-held-protocol']);   // the last was folded into observability-config; its older runs still name it
const VALUE = 'network-derivation-protocol';
const LABEL = { package: 'Change package', value: 'Value worked out', program: 'Program report', report: 'Report', plan: 'Plan' } as const;

const plain = (t: string) => t.replace(/\s*\(protocol:[^)]*\)\s*$/i, '').trim();
const ticketOf = (t: string) => /^([A-Z]{2,10}\d{4,})\b/.exec(t)?.[1] ?? null;
const withoutTicket = (t: string) => plain(t).replace(/^[A-Z]{2,10}\d{4,}\b[:\s-]*/, '');
/** Only characters that every ticket system and file system takes. */
const safe = (t: string, max: number) => t.replace(/[^A-Za-z0-9 ._()-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[ .-]+$/, '');

type StateTask = Pick<ReportTask, 'id' | 'type' | 'stageId' | 'ownsStageId' | 'protocol' | 'releasable' | 'outcome' | 'created'>;
/** The runs a person started: every pipeline that is not a step of another one. */
const rootsOf = <T extends StateTask>(tasks: T[]): T[] => {
  const owned = new Set(tasks.flatMap((t) => (t.type === 'PIPELINE' && t.ownsStageId ? [t.ownsStageId] : [])));
  return tasks.filter((t) => t.type === 'PIPELINE' && !(t.stageId && owned.has(t.stageId) && t.stageId !== t.ownsStageId));
};
/** The ONE rule for how a run ended. The project list, the Reports box and the cost table all use it, so they cannot disagree. */
function runState(root: StateTask, legs: StateTask[], reportAt: (taskId: string) => Date | undefined): RunState {
  if (root.protocol !== PROGRAM) return root.outcome === 'approved' ? 'approved' : root.outcome ? 'not-released' : 'unfinished';
  const at = reportAt(root.id);
  if (root.releasable === 'false') return 'not-released';
  if (root.releasable !== 'true' || !at) return 'unfinished';
  if (legs.some((l) => (reportAt(l.id)?.getTime() ?? 0) > at.getTime())) return 'changed-since';
  return legs.some((l) => l.outcome !== 'approved') ? 'not-released' : 'released';
}

export interface RunResult { taskId: string; state: RunState; isProgram: boolean }
/** How each run of one project ended, newest first. */
export function runResults(pipelines: StateTask[], reports: Array<{ taskId: string; created: Date }>): RunResult[] {
  const at = new Map(reports.map((r) => [r.taskId, r.created]));
  return rootsOf(pipelines).sort((a, b) => b.created.getTime() - a.created.getTime())
    .map((r) => ({ taskId: r.id, isProgram: r.protocol === PROGRAM, state: runState(r, pipelines.filter((l) => l.type === 'PIPELINE' && l.id !== r.id && l.stageId !== null && l.stageId === r.ownsStageId), (id) => at.get(id)) }));
}

function keptFiles(receipt: ReceiptRow | undefined, copies: Map<string, KeptCopy>): KeptFile[] {
  if (!receipt) return [];
  let m: { state?: unknown; files?: unknown; edits?: unknown }; try { m = JSON.parse(receipt.content); } catch { return []; }
  if (m?.state !== 'applied' || !Array.isArray(m.files)) return [];
  const edits = Array.isArray(m.edits) ? (m.edits as Array<{ handle?: unknown }>) : [];
  return (m.files as Array<Record<string, unknown>>).flatMap((f) => {
    const base = copies.get(String(f.baseRefId)), after = copies.get(String(f.candidateRefId));
    // eslint-disable-next-line no-control-regex
    if (typeof f.handle !== 'string' || !/^H\d{1,3}$/.test(f.handle) || typeof f.path !== 'string' || !/^[^\x00-\x1f\x7f"`]{1,300}$/.test(f.path) || !base || !after) return [];
    const repo = /^github:([\w.-]+):([\w.-]+)$/.exec(base.target); const revision = base.revision && /^[0-9a-f]{40}$/.test(base.revision) ? base.revision : null;
    return [{ handle: f.handle, path: f.path, edits: edits.filter((e) => e.handle === f.handle).length, linesBefore: base.lines, linesAfter: after.lines, secretsRemoved: base.redacted, repo: repo ? `${repo[1]}/${repo[2]}` : null, revision, executionId: receipt.executionId }];
  });
}

export function buildRunReports(tasks: ReportTask[], files: ReportFile[], receipts: ReceiptRow[], copies: KeptCopy[], approvals: Approval[]): RunReports[] {
  const fileOf = new Map(files.map((f) => [f.taskId, f])); const receiptOf = new Map(receipts.map((r) => [r.taskId, r])); const copyOf = new Map(copies.map((c) => [c.id, c]));
  const inOrder = [...tasks].sort((a, b) => a.created.getTime() - b.created.getTime());
  const roots = rootsOf(inOrder);

  return roots.flatMap((root): RunReports[] => {
    const inside = root.ownsStageId ? inOrder.filter((t) => t.stageId === root.ownsStageId && t.id !== root.id) : [];
    const isProgram = root.protocol === PROGRAM; const legs = isProgram ? inside.filter((t) => t.type === 'PIPELINE') : []; const rootFile = fileOf.get(root.id);
    const title = plain(root.title); const base = ticketOf(title) ?? (safe(title, 50) || 'pAIchart run');
    const kindOf = (t: ReportTask) => (PACKAGE.has(t.protocol ?? '') ? 'package' as const : t.protocol === VALUE ? 'value' as const : 'report' as const);
    const plan = isProgram ? inside.find((t) => t.agentRole === 'program_architect' && fileOf.has(t.id)) : undefined;

    const picked: Array<{ task: ReportTask; file: ReportFile; kind: RunReport['kind']; about: string }> = [];
    for (const want of ['package', 'report', 'value'] as const) for (const leg of legs) { const f = fileOf.get(leg.id); if (f && kindOf(leg) === want) picked.push({ task: leg, file: f, kind: want, about: withoutTicket(leg.title) }); }
    if (rootFile) picked.push({ task: root, file: rootFile, kind: isProgram ? 'program' : kindOf(root), about: isProgram ? 'what to apply, in which order, and what was not tested' : withoutTicket(root.title) });
    if (plan) picked.push({ task: plan, file: fileOf.get(plan.id)!, kind: 'plan', about: 'what the program set out to do' });
    if (!picked.length) return [];

    const state = runState(root, legs, (id) => fileOf.get(id)?.created);

    const stages = new Set([root.ownsStageId, ...legs.map((l) => l.ownsStageId)].filter(Boolean)); const last = new Map<string, Date>();
    for (const a of approvals) if (a.stageId && stages.has(a.stageId) && (last.get(a.name)?.getTime() ?? 0) < a.at.getTime()) last.set(a.name, a.at);
    return [{
      taskId: root.id, title, isProgram, state, approvedBy: [...last].map(([name, at]) => ({ name, at: at.toISOString() })),
      reports: picked.map((p, i) => ({
        artifactId: p.file.artifactId, kind: p.kind, label: LABEL[p.kind], about: p.about,
        fileName: `${safe([`${usable(state) ? '' : 'NOT RELEASED - '}${base} - ${i + 1} ${LABEL[p.kind].toLowerCase()}`, ...(p.kind === 'program' || p.kind === 'plan' ? [] : [p.about])].join(' - '), 116)}.md`,
        keptFiles: p.kind === 'package' ? keptFiles(receiptOf.get(p.task.sourceTaskId ?? ''), copyOf) : [],
      })),
      reviewTaskIds: tasks.filter((t) => t.agentRole === 'change_reviewer' && t.stageId && stages.has(t.stageId)).map((t) => ({ id: t.id, what: isProgram && t.stageId === root.ownsStageId ? 'final review of the whole program' : 'review of one step' })),
    }];
  }).reverse();
}

/** Where a person sees whether the file changed after the package was written. Their own GitHub access decides what they see. */
export const historyUrl = (k: KeptFile): string | null => (k.repo ? `https://github.com/${k.repo}/commits/HEAD/${k.path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}` : null);

/** Goes on the ticket with a change package: whoever applies it there does not see what pAIchart says about it (owner, 2026-12-31). */
export const TICKET_NOTE = 'The rollback and the checks in the attached change package were written by an AI agent. They have not been run on a live system.';

/** Text to paste into a chat connected to pAIchart. Built from ids and checked values only: a task's title was written by somebody else, so it stays out. */
export function chatRequests(run: RunReports): Array<{ title: string; text: string }> {
  const out: Array<{ title: string; text: string }> = []; const main = run.reports.filter((r) => r.kind !== 'plan'); const packages = run.reports.filter((r) => r.kind === 'package');
  const warn = usable(run.state) ? '' : ' This run was not released, so nothing in it may be applied. Say so first.';
  const list = main.map((r) => `- artifact-${r.artifactId}: save as "${r.fileName}"`).join('\n');
  if (main.length) out.push({ title: main.length === 1 ? 'Get the report' : 'Get the reports', text: `Fetch these from pAIchart and save each one exactly as it is, under the name given. Use the download link in each answer if you can, instead of retyping the text. If an answer opens with a warning about what was not verified, show me the warning too.${packages.length && usable(run.state) ? ` If I ask you to attach a change package to a ticket, add this sentence to the ticket's note, word for word: "${TICKET_NOTE}"` : ''}${warn}\n${list}` });
  if (packages.length) out.push({ title: 'Explain it before I approve or apply it', text: `Fetch ${packages.map((r) => `artifact-${r.artifactId}`).join(', ')} from pAIchart. In plain words, tell me what changes, what stays the same, how to undo it, and what was not tested, including any warning the answer opens with. Quote configuration exactly.${warn}` });
  const kept = packages.flatMap((r) => r.keptFiles);
  if (kept.length && !run.demo) out.push({ title: 'Show exactly what changed (a diff)', text: `Get both kept copies of each file below from pAIchart: project(action: "held.get", executionId, handle, kind), once with kind "BASE" (as it was read) and once with kind "CANDIDATE" (with the change). Save them as before and after, and check that the sha256 of each saved file equals the blobSha256 in its answer. Then run diff -u on the two and show me the result exactly as it is. Don't describe it instead. Passwords and keys are replaced in both copies, so they are for comparing, never for loading onto a system.\n${kept.map((k) => `- ${k.handle}, ${k.path}: executionId "${k.executionId}"`).join('\n')}` });
  if (run.reviewTaskIds.length) {
    const ok = usable(run.state); const ids = [...(ok ? [] : [{ id: run.taskId, what: 'the run itself' }]), ...run.reviewTaskIds];
    out.push({ title: ok ? 'What did the reviewers check?' : 'Why was it not released?', text: `From pAIchart, get perform(action: "agent.results", parameters: { taskId, verbose: true }) for each of these:\n${ids.map((r) => `- ${r.id}: ${r.what}`).join('\n')}\n${ok ? 'Tell me what the reviewers checked, and what they did not: look for "NOT CHECKED" and "ACCEPTED-FROM-CLAIMS" in their answers.' : 'Tell me why this run was not released and what has to change before another try.'}` });
  }
  return out;
}
