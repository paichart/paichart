/**
 * report-body — which lines of a report are TEXT an agent wrote, and which are DATA blocks it copied. PURE.
 *
 * Shared by the two report measures, `derivedClaims` (v2) and `reportNumbers` (v1), so that they skip exactly the same lines.
 *
 * THE RULE (DERIVED-CLAIMS-APPENDIX-BLIND, 2026-12-11): only a DATA block is skipped. A data block is a fenced block whose info
 * string is `json` / `yaml` / `yml`, or whose first non-blank line opens a JSON value (`{` or `[`). Prose is checked wherever it
 * sits, including:
 *   - under a "Source totals (as returned)" / "SOURCE BLOCK" heading. derivedClaims v1 skipped those sections, but the agent
 *     types them itself;
 *   - inside a fence that is not data.
 * Run 3's false release ("InternetDB: 4 of 9 IPs have `recorded:true`", truth 5, APPROVED 90) was agent-typed prose inside a
 * 4-backtick fence under "Source totals (as returned)", so derivedClaims v1 could not see it
 * (cline_docs/reviews/report-number-check-2026-12-11/CORPUS.md §2).
 *
 * Fences follow CommonMark: a fence opens with ≥ 3 backticks and closes with a line of at least as many backticks and no info
 * string. A fence opened inside another fence (```json inside ````) is nested; an outer non-data fence does not hide an inner
 * data fence's contents, and an inner data fence does not hide the outer fence's prose.
 */
export interface ReportBodyLine {
  /** 1-based line number in the deliverable. */
  line: number;
  text: string;
  /** Inside at least one data fence: the line is skipped by both measures. */
  inData: boolean;
  /** A fence delimiter line itself (never checked). */
  fenceLine: boolean;
}

const FENCE_RE = /^\s*(`{3,})(.*)$/;

export function reportBodyLines(md: string): ReportBodyLine[] {
  const out: ReportBodyLine[] = [];
  const lines = md.split('\n');
  const stack: Array<{ ticks: number; data: boolean }> = [];
  lines.forEach((text, idx) => {
    const fm = FENCE_RE.exec(text);
    if (fm) {
      const ticks = fm[1].length;
      const info = fm[2].trim().toLowerCase();
      const top = stack[stack.length - 1];
      if (top && !info && ticks >= top.ticks) {
        stack.pop();
      } else {
        const next = lines.slice(idx + 1).find((l) => l.trim().length > 0) ?? '';
        const data = /^(json|yaml|yml)\b/.test(info) || /^[{[]/.test(next.trim());
        stack.push({ ticks, data });
      }
      out.push({ line: idx + 1, text, inData: stack.some((f) => f.data), fenceLine: true });
      return;
    }
    out.push({ line: idx + 1, text, inData: stack.some((f) => f.data), fenceLine: false });
  });
  return out;
}

/** The lines both measures read: not a fence delimiter, not inside a data fence. */
export function reportTextLines(md: string): ReportBodyLine[] {
  return reportBodyLines(md).filter((l) => !l.fenceLine && !l.inData);
}
