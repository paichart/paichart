/**
 * held-edit-display — DISPLAY ONLY. Wraps a bare Held File Edits block (`<<<<<<< SEARCH H<n>` … `=======` … `>>>>>>> REPLACE`,
 * or `<<<<<<< create …` … `>>>>>>> create`) in a code fence before the GUI renders a report as Markdown.
 *
 * Why: the edit grammar (`lib/agents/harness/held-bytes/edits.ts`) lets an Author leave a block bare, and most do (39 of 44
 * config_change_author packages, 30 days to 2026-12-01). Rendered as Markdown, a bare block is wrong, not just ugly: the line
 * above `=======` becomes a setext HEADING (the SEARCH lines, in large type), the REPLACE lines run together into one
 * paragraph, the divider disappears, and `>>>>>>>` becomes seven nested blockquotes. A gate reviewer cannot see what is
 * replaced with what.
 *
 * What it never does: touch the stored artifact, anything an agent reads, or the parser. It runs on the string handed to
 * the renderer only. A block already inside a fence, or one with no closing marker, is left exactly as written.
 * `scripts/test-held-edit-display.ts` pins the markers to edits.ts's exported constants and proves the platform parser
 * reads the same blocks from the wrapped text as from the original.
 *
 * No imports, so a client component can load it (edits.ts pulls server-side modules).
 */

/** Opening marker of a replace or create block (edits.ts SEARCH_MARKER / CREATE_OPEN_MARKER + a space). */
export const DISPLAY_OPEN_RE = /^<{7} (?:SEARCH|create) /;
/** Closing marker of a replace or create block (edits.ts REPLACE_MARKER / CREATE_CLOSE_MARKER). */
export const DISPLAY_CLOSE_RE = /^>{7} (?:REPLACE|create)[ \t]*$/;
/** A fence line, the same test `markdown-fence.ts` uses. */
const FENCE_RE = /^[ \t]{0,3}(```|~~~)/;

function longestBacktickRun(lines: string[]): number {
  let max = 0;
  for (const l of lines) for (const m of l.matchAll(/`+/g)) max = Math.max(max, m[0].length);
  return max;
}

export function fenceBareHeldEditBlocks(markdown: string): string {
  if (!markdown || !markdown.includes('<<<<<<<')) return markdown;
  const lines = markdown.split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(FENCE_RE);
    if (f) {
      if (fence === null) fence = f[1]; else if (f[1] === fence) fence = null;
      out.push(line);
      continue;
    }
    if (fence === null && DISPLAY_OPEN_RE.test(line)) {
      // Find this block's closing marker. A fence line or a second opener first means the block is not well-formed:
      // leave it as written rather than guess where it ends.
      let close = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (FENCE_RE.test(lines[j]) || DISPLAY_OPEN_RE.test(lines[j])) break;
        if (DISPLAY_CLOSE_RE.test(lines[j])) { close = j; break; }
      }
      if (close !== -1) {
        const body = lines.slice(i, close + 1);
        const tick = '`'.repeat(Math.max(3, longestBacktickRun(body) + 1));
        out.push(tick + 'text', ...body, tick);
        i = close;
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}
