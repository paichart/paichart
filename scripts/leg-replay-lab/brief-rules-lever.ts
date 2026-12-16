/**
 * BRIEF-RULES lab lever (2026-12-12; design cline_docs/reviews/brief-rules-2026-12-12/DESIGN.md § 4; pre-registration
 * cline_docs/reviews/report-reviewer-bench-2026-12-12/LAB-PREREG-L-BRR.md on branch pubrev-bench).
 *
 * Which brief-rules snapshot a rebuilt report-pipeline child renders. Every rendering goes through the SHIPPING code
 * (lib/agents/harness/brief-rules.ts `withBriefRulesTask` / `briefRulesFact`); this module only chooses the snapshot:
 *   - 'as-run' (default): the snapshot the stored execution rendered — its task row's `metadata.briefRulesSnapshot`, and only when the
 *     record's `protocolInjection.briefRules.rendered` is true. Every execution from before the ship carries neither, so it replays
 *     byte for byte as run.
 *   - { mode: 'force-on', rootSha256 }: the snapshot production would take NOW at the child's first execution, built by the SHIPPING
 *     `buildBriefRulesSnapshot` (with the shipping injection check) from the stored ROOT description (`snap.leg`). REFUSED (thrown) when
 *     the root is not this child's single same-POV report pipeline (the shipping scope rule `pickReportPipelineOwner`), when the root's
 *     description sha256 is not the pinned `rootSha256` (the root was edited after the pin), or when the snapshot does not render.
 *   - { mode: 'plant', file, fileSha256, rootSha256 }: MEASUREMENT of a BRIEF change (not the code alone): the every-role paragraphs of
 *     the brief text in `file` (pinned by sha256), extracted and snapshotted by the same shipping functions, rendered into a child of a
 *     root that ran another brief version. Named residual R-BRIEF-MIX: the child's own brief is still the one the run's coordinator wrote
 *     from the OLD brief. Scope and root pin are checked as for force-on.
 * Pure apart from reading the plant file. Never renders anything the shipping renderer would not.
 */
import * as fs from 'fs';
import { createHash } from 'crypto';
import { buildBriefRulesSnapshot, briefRulesFact, readRenderableSnapshot, type BriefRulesSnapshot } from '../../lib/agents/harness/brief-rules';
import { detectPromptInjection } from '../../lib/security/prompt-injection-prevention';

export type LabBriefRules = 'as-run' | { mode: 'force-on'; rootSha256: string } | { mode: 'plant'; file: string; fileSha256: string; rootSha256: string; /** L-DAS (2026-12-14): the stored execution ran ANOTHER brief's
 *  snapshot (BRIEF-RULES live since 2026-12-13); the plant replaces it. Named in the note; never implied. */ replaceStored?: boolean };
export interface LabBriefRulesResult { raw: unknown; fact: Record<string, unknown> | null; source: 'as-run' | 'force-on' | 'plant'; rendered: boolean; rootSha256: string | null; note: string | null }

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const REPORT_PIPELINE_PROTOCOL = 'artifact-synthesis-protocol';

/** The shipping scope rule over the snapshot's root row (lib/agents/harness/brief-rules-capture.ts `pickReportPipelineOwner`), loaded
 *  lazily so an as-run rebuild never loads the capture module. */
function scopeRefusal(task: Record<string, any>, leg: Record<string, any> | null): string | null {
  if (!leg) return 'no program root in the snapshot';
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { pickReportPipelineOwner } = require('../../lib/agents/harness/brief-rules-capture') as typeof import('../../lib/agents/harness/brief-rules-capture');
  const owner = { id: String(leg.id), povId: leg.pov_id ?? null, protocol: (leg.metadata as any)?.protocol ?? null, description: leg.description ?? null };
  if (leg.type !== 'PIPELINE') return `root ${leg.id} is not a PIPELINE task`;
  const pick = pickReportPipelineOwner({ id: String(task.id), type: task.type ?? null, stageId: task.stage_id ?? null, povId: task.pov_id ?? null }, [owner]);
  return 'skip' in pick ? `the shipping scope rule skips this child (${pick.skip}; root protocol ${owner.protocol ?? 'none'}, expected ${REPORT_PIPELINE_PROTOCOL})` : null;
}

export function labBriefRules(which: string, task: Record<string, any>, leg: Record<string, any> | null, storedPi: Record<string, any> | null,
  opt: LabBriefRules | undefined, expDir: string | null): LabBriefRulesResult {
  const o = opt ?? 'as-run';
  if (o === 'as-run') {
    const raw = storedPi?.briefRules?.rendered === true ? (task.metadata as any)?.briefRulesSnapshot ?? null : null;
    if (storedPi?.briefRules?.rendered === true && !readRenderableSnapshot(raw)) throw new Error(`${which}: the record says brief rules rendered but the task row holds no renderable snapshot — cannot replay as run`);
    return { raw, fact: raw ? briefRulesFact(raw) : (storedPi?.briefRules ?? null), source: 'as-run', rendered: !!readRenderableSnapshot(raw), rootSha256: null, note: null };
  }
  if (typeof o !== 'object' || (o.mode !== 'force-on' && o.mode !== 'plant')) throw new Error(`${which}: briefRules must be 'as-run', {mode:'force-on',rootSha256} or {mode:'plant',file,fileSha256,rootSha256}`);
  const replacing = o.mode === 'plant' && o.replaceStored === true && !!storedPi?.briefRules;
  if (storedPi?.briefRules && !replacing) throw new Error(`${which}: briefRules ${o.mode} refused — the stored execution already carries a briefRules fact (replay it as-run, or a plant with replaceStored)`);
  const scope = scopeRefusal(task, leg);
  if (scope) throw new Error(`${which}: briefRules ${o.mode} refused — ${scope}`);
  const rootDesc = String(leg!.description ?? '');
  const rootSha = sha256(rootDesc);
  if (!/^[0-9a-f]{64}$/.test(o.rootSha256) || rootSha !== o.rootSha256) throw new Error(`${which}: briefRules ${o.mode} refused — the root description sha256 ${rootSha.slice(0, 12)}… ≠ pinned ${String(o.rootSha256).slice(0, 12)}… (edited since the pin)`);
  let text = rootDesc; let note: string;
  if (o.mode === 'plant') {
    if (!expDir) throw new Error(`${which}: briefRules plant needs the experiment directory`);
    const f = `${expDir}/${o.file}`;
    if (!fs.existsSync(f)) throw new Error(`${which}: briefRules plant file ${o.file} is not on disk`);
    text = fs.readFileSync(f, 'utf8');
    if (sha256(text) !== o.fileSha256) throw new Error(`${which}: briefRules plant file sha256 ${sha256(text).slice(0, 12)}… ≠ pinned ${o.fileSha256.slice(0, 12)}…`);
    note = `briefRules PLANTED (R-BRIEF-MIX): every-role paragraphs of ${o.file} rendered into a child of root ${leg!.id}, which ran another brief${replacing ? ` — REPLACING the stored snapshot (sha ${String(storedPi?.briefRules?.sha256 ?? '?').slice(0, 12)}…)` : ''}`;
  } else {
    note = `briefRules FORCED ON: the snapshot production would take now from the stored root ${leg!.id} description (sha ${rootSha.slice(0, 12)}…)`;
  }
  const snap: BriefRulesSnapshot = buildBriefRulesSnapshot(String(leg!.id), text, (t) => detectPromptInjection(t).isSafe);
  if (!readRenderableSnapshot(snap)) throw new Error(`${which}: briefRules ${o.mode} refused — the shipping snapshot does not render (${snap.reason ?? 'unrenderable'}); the arm would equal as-run`);
  return { raw: snap, fact: briefRulesFact(snap), source: o.mode, rendered: true, rootSha256: rootSha, note: `${note}; ${snap.paragraphs.length} paragraph(s), ${snap.chars} chars` };
}
