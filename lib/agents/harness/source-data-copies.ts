/**
 * SBPW v1 — R3, the heading-blind COPY fact (`sourceDataCopies`, 2026-12-16; SBPW-OWNER-DECISIONS.md item 6). Operator-only, measure-only.
 *
 * On an opted-in brief no agent should copy the source data any more: the platform writes it. This counts what an agent's output still
 * carries, IGNORING headings (a copy under a renamed heading, or none, is still a copy): every fenced code block anywhere in the output,
 * how many parse as JSON, and how many EQUAL a recorded answer exactly (the move 1b comparison: diffJv leaves 0, R9 alternate on a
 * rewritten call). Gates nothing and renders nowhere in v1.
 *
 * The recorded answers: the Acquirer's own calls (Acquirer), or the Acquirer reached through the RECORDED chain (Harvester / Writer).
 * Never throws: every failure is a named `checked: false` reason. Logs nothing of the text.
 */
import { recordedServiceAnswers } from './raw-tool-witness';
import { diffJv, fromJs, newWork, parseStrictJson, WorkCapExceeded, type JV } from './source-block-compare';
import { findChainedAcquirer, type SourceBlockDb } from './source-block-compare-enrichment';
import { parseSourceBlocksInWorker, type SourceBlockNode } from './markdown-outline';
import { withinParseGuard } from './disposition-report';
import { SOURCE_DATA_ACQUIRER_ROLE } from './source-data';

export const SOURCE_DATA_COPIES_VERSION = 1;
const PARSE_BUDGET_MS = 4000;
const MAX_BLOCKS = 64;

export interface SourceDataCopiesFact {
  version: number;
  checked: boolean;
  reason?: string;
  fencedBlocks?: number;
  jsonBlocks?: number;
  /** Blocks EQUAL to a recorded answer (any call). */
  copiesOfRecordedAnswers?: number;
  /** The recorded call indexes those copies equal (deduplicated, sorted). */
  copiedCalls?: number[];
}

const notChecked = (reason: string): SourceDataCopiesFact => ({ version: SOURCE_DATA_COPIES_VERSION, checked: false, reason });

/** Pure half: given the parsed node list and the recorded tool calls. */
export function countSourceDataCopies(nodes: readonly SourceBlockNode[], toolCalls: unknown): SourceDataCopiesFact {
  const code = nodes.filter((n) => n.kind === 'c').slice(0, MAX_BLOCKS);
  const answers: Array<{ call: number; jv: JV; rewritten: boolean }> = [];
  for (const r of recordedServiceAnswers(toolCalls)) {
    if (r.state !== 'ok') continue;
    for (const f of r.forms) {
      if (f.text !== undefined) { const p = parseStrictJson(f.text); if (p.ok) answers.push({ call: r.call, jv: p.value, rewritten: r.rewritten }); }
      else answers.push({ call: r.call, jv: fromJs(f.value), rewritten: r.rewritten });
    }
  }
  let json = 0; const copied = new Set<number>(); let copies = 0;
  const work = newWork();
  try {
    for (const n of code) {
      const p = parseStrictJson(n.value ?? '');
      if (!p.ok) continue;
      json++;
      const hit = answers.find((a) => diffJv(a.jv, p.value, a.rewritten, work).leaves === 0);
      if (hit) { copies++; copied.add(hit.call); }
    }
  } catch (e) {
    if (e instanceof WorkCapExceeded) return notChecked('work-cap');
    throw e;
  }
  return { version: SOURCE_DATA_COPIES_VERSION, checked: true, fencedBlocks: code.length, jsonBlocks: json, copiesOfRecordedAnswers: copies,
    copiedCalls: [...copied].sort((a, b) => a - b) };
}

/** Impure half. Never throws. */
export async function computeSourceDataCopies(db: SourceBlockDb, input: { agentRole: string | null; executionId: string | null;
  finalResponse: string | null | undefined; ownToolCalls: unknown; parse?: (t: string, ms: number) => Promise<SourceBlockNode[]> }): Promise<SourceDataCopiesFact> {
  try {
    const text = typeof input.finalResponse === 'string' ? input.finalResponse : '';
    if (!text) return notChecked('no-deliverable');
    let toolCalls: unknown = input.ownToolCalls;
    if (input.agentRole !== SOURCE_DATA_ACQUIRER_ROLE) {
      if (!input.executionId) return notChecked('no-execution-id');
      const acq = await findChainedAcquirer(db, input.executionId);
      if (!acq.ok) return notChecked(acq.reason);
      toolCalls = acq.toolCalls;
    }
    if (!withinParseGuard(text)) return notChecked('parse-guarded');
    let nodes: SourceBlockNode[];
    try { nodes = await (input.parse ?? parseSourceBlocksInWorker)(text, PARSE_BUDGET_MS); } catch (err) {
      return notChecked(err instanceof Error && err.message === 'outline-timeout' ? 'parse-timeout' : 'parse-failed');
    }
    return countSourceDataCopies(nodes, toolCalls);
  } catch {
    return notChecked('enrichment-error');
  }
}
