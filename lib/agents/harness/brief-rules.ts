/**
 * BRIEF-RULES (2026-12-12; design cline_docs/reviews/brief-rules-2026-12-12/DESIGN.md; register BRIEF-RULES-PARAPHRASED).
 *
 * A report brief's every-role rules live in the PIPELINE task's description. The coordinating harness agent writes each child's
 * brief itself, so before this the rules reached a child only as the coordinator chose to rewrite them (triage v4.6: the Writer got
 * "see Harvester brief for full text", the Reviewer no rule-table thresholds). The platform now copies those paragraphs byte for
 * byte into every child of a report pipeline, beside the child's own description.
 *
 * This module is PURE (no prisma, no logger): the grammar, the snapshot builder and the renderer. The prepare step writes the
 * snapshot (`metadata.briefRulesSnapshot`, on AUDIT_STRIP_KEYS — only the platform writes it); the prompt builders render it.
 *
 * FAIL-SAFE: every failure answers "render nothing", which is today's prompt exactly. Nothing here throws to a caller.
 */
import { createHash } from 'crypto';

/** Total cap on the copied paragraphs (D5). Today's triage with DISPOSITION RULES ≈ 8.5K. Raised 12,000 → 14,000 on 2026-12-23
 *  (owner): posture v6.4 sat at 11,997 and its aligned counting rule (v6.5) needs 12,268; over the cap nothing is copied at all. */
export const BRIEF_RULES_MAX_CHARS = 14_000;

/**
 * The label shape (D4): an UPPER-CASE label at line start, then ` (`, then a parenthetical that names "every role".
 * Matches `NUMBERS RULE (applies to every role): …`, `NUMBERS AND VALUES RULE (applies to every role): …`,
 * `HANDOFF FORMAT (mandatory, every role): …`, `DOMAIN NOTES (… given facts for every role: …)`.
 * Does NOT match a bold label (`**X** (every role)`), a lower-case label, or a parenthetical without "every role".
 */
export const BRIEF_RULE_LABEL_RE = /^([A-Z][A-Z&\- ]*[A-Z]) \(([^)\n]*)(\)|$)/;

export const BRIEF_RULES_HEADER =
  '**Report Brief Rules (Platform-Copied):** The paragraphs below are copied byte for byte by the platform from this report ' +
  "pipeline's brief; the run's owner wrote them for every role, and the platform did not write or check them. Each applies to you " +
  'as far as its own words reach your role. Where your brief above restates, shortens or leaves out one of them, these words ' +
  'govern; where one conflicts with your protocol or role guidance, the protocol governs.';

/**
 * The closing line (L-BRR crib, 2026-12-12): with the block rendered after the child's brief, the brief's own final-response
 * instruction (e.g. a reviewer's terminal `## VERDICT:` template) was no longer the last thing the child read, and 1 of 6 crib
 * samples copied the grammar line literally (unparseable; base rate 0 of 157 without the block). The footer hands the ending back
 * to the child's own brief and says to FILL any template (prompt-construction: "exactly" pushed toward copying). Role-neutral: it
 * names no block, so it is the same text for every role.
 */
export const BRIEF_RULES_FOOTER =
  "**End of Report Brief Rules.** Your own brief's instructions for how to end your final response still apply after these rules: " +
  "finish as your brief above says, filling in any template it gives with your own values (one value where it lists choices), " +
  "never copying the template's own text.";

export type BriefRulesReason =
  | 'no-rule-paragraphs'
  | 'over-cap'
  | 'injection-check-failed'
  | 'header-collision'
  | 'error';

export interface BriefRulesSnapshot {
  version: 1;
  fromTaskId: string;
  /** sha256 of the WHOLE root description at copy time — joins report-measures runIdentity.briefSha256. */
  fromBriefSha256: string;
  /** Present only when paragraphs were copied. */
  paragraphs: string[];
  chars: number;
  /** sha256 of the joined paragraphs (what the child reads). */
  sha256: string | null;
  /** Why nothing renders, when nothing does. Absent when paragraphs render. */
  reason?: BriefRulesReason;
  injectionCheck: 'passed' | 'failed' | 'not-run';
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** True when the line is a bullet (`- x` or indented `  - x`). */
const isBulletLine = (line: string) => /^\s*- /.test(line);

/**
 * Split text into blank-line-separated paragraphs, never splitting inside a ``` fence. Returns the exact bytes of each
 * paragraph (line endings inside a paragraph kept as `\n`). A fenced block is part of whatever paragraph it sits in.
 */
export function splitParagraphs(text: string): string[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (!inFence && line.trim() === '') {
      if (cur.length) out.push(cur.join('\n'));
      cur = [];
      continue;
    }
    cur.push(line);
  }
  if (cur.length) out.push(cur.join('\n'));
  return out;
}

/** Does this paragraph open with an every-role rule label? Fenced paragraphs never do (a label inside a fence is code). */
export function isRuleParagraph(paragraph: string): boolean {
  const first = paragraph.split('\n', 1)[0];
  if (/^\s*```/.test(first)) return false;
  const m = BRIEF_RULE_LABEL_RE.exec(first);
  return !!m && /\bevery role\b/i.test(m[2]);
}

/**
 * The every-role rule paragraphs of a brief, in brief order, exact bytes. A rule paragraph runs on through any directly following
 * paragraphs made only of bullet lines (D4 — one run-on rule for every label).
 */
export function extractRuleParagraphs(description: string): string[] {
  const paras = splitParagraphs(description);
  const out: string[] = [];
  for (let i = 0; i < paras.length; i++) {
    if (!isRuleParagraph(paras[i])) continue;
    let p = paras[i];
    while (i + 1 < paras.length && paras[i + 1].split('\n').every(isBulletLine)) {
      p += '\n\n' + paras[++i];
    }
    out.push(p);
  }
  return out;
}

/**
 * Build the frozen snapshot from the owning report pipeline's description (D1, D5, D6). Never throws.
 * `checkInjection` is injected (the platform passes `detectPromptInjection(x).isSafe`), keeping this module pure.
 */
export function buildBriefRulesSnapshot(
  fromTaskId: string,
  description: string,
  checkInjection: (text: string) => boolean
): BriefRulesSnapshot {
  const base = { version: 1 as const, fromTaskId, fromBriefSha256: '', paragraphs: [] as string[], chars: 0, sha256: null };
  try {
    base.fromBriefSha256 = sha256(description ?? '');
    const paragraphs = extractRuleParagraphs(description ?? '');
    if (paragraphs.length === 0) return { ...base, reason: 'no-rule-paragraphs', injectionCheck: 'not-run' };
    const joined = paragraphs.join('\n\n');
    if (joined.length > BRIEF_RULES_MAX_CHARS) {
      return { ...base, chars: joined.length, reason: 'over-cap', injectionCheck: 'not-run' };
    }
    const lines = joined.split('\n').map((l) => l.trim());
    if (lines.includes(BRIEF_RULES_HEADER) || lines.includes(BRIEF_RULES_FOOTER) || /Report Brief Rules \(Platform-Copied\)|End of Report Brief Rules/.test(joined)) {
      return { ...base, chars: joined.length, reason: 'header-collision', injectionCheck: 'not-run' };
    }
    let safe = false;
    try {
      safe = checkInjection(joined) === true;
    } catch {
      safe = false;
    }
    if (!safe) return { ...base, chars: joined.length, reason: 'injection-check-failed', injectionCheck: 'failed' };
    return { ...base, paragraphs, chars: joined.length, sha256: sha256(joined), injectionCheck: 'passed' };
  } catch {
    return { ...base, paragraphs: [], reason: 'error', injectionCheck: 'not-run' };
  }
}

/** Read a stored snapshot defensively (it is jsonb). Returns null unless it is a well-formed, renderable snapshot. */
export function readRenderableSnapshot(raw: unknown): BriefRulesSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<BriefRulesSnapshot>;
  if (s.version !== 1 || s.reason || s.injectionCheck !== 'passed') return null;
  if (!Array.isArray(s.paragraphs) || s.paragraphs.length === 0 || !s.paragraphs.every((p) => typeof p === 'string')) return null;
  const joined = s.paragraphs.join('\n\n');
  if (joined.length > BRIEF_RULES_MAX_CHARS || s.sha256 !== sha256(joined)) return null; // a tampered or truncated copy never renders
  return s as BriefRulesSnapshot;
}

/** The block rendered after the child's description (D7, D8). */
export function renderBriefRulesBlock(snapshot: BriefRulesSnapshot): string {
  return [BRIEF_RULES_HEADER, '', snapshot.paragraphs.join('\n\n'), '', BRIEF_RULES_FOOTER].join('\n');
}

/** Append the block to a description (both copies use this). Unrenderable ⇒ the description unchanged, byte for byte. */
export function withBriefRules(description: string, rawSnapshot: unknown): string {
  const snap = readRenderableSnapshot(rawSnapshot);
  if (!snap) return description;
  return `${description}\n\n${renderBriefRulesBlock(snap)}`;
}

/** A COPY of the task with the block appended to its description (both builders render this copy). Unrenderable ⇒ the SAME object. */
export function withBriefRulesTask<T extends { description?: string | null }>(task: T, rawSnapshot: unknown): T {
  if (!readRenderableSnapshot(rawSnapshot)) return task;
  return { ...task, description: withBriefRules(task.description ?? '', rawSnapshot) };
}

/** The run-record fact (D9): counts and hashes only, never text. Null ⇒ write NO key. */
export function briefRulesFact(rawSnapshot: unknown): Record<string, unknown> | null {
  if (!rawSnapshot || typeof rawSnapshot !== 'object') return null;
  const s = rawSnapshot as Partial<BriefRulesSnapshot>;
  if (s.version !== 1) return null;
  const rendered = !!readRenderableSnapshot(rawSnapshot);
  return {
    rendered,
    paragraphs: rendered ? s.paragraphs!.length : 0,
    chars: typeof s.chars === 'number' ? s.chars : 0,
    sha256: rendered ? s.sha256 : null,
    fromBriefSha256: typeof s.fromBriefSha256 === 'string' ? s.fromBriefSha256 : null,
    ...(rendered ? {} : { reason: s.reason ?? 'unrenderable' }),
  };
}
