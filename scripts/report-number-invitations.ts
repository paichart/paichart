/**
 * NUMBER-INVITATION-LINT (2026-12-10) — a REPORT, never a gate (exit 0 always).
 *
 * WHY. Agents copy a returned value reliably and form one unreliably (pattern
 * `.claude/knowledge/patterns/source-computed-derived-claims-pattern.md`). Every wrong number in the Detection Showcase
 * audits sat in a sentence the TEXT invited the agent to compute: "<N> IPs suggested", "the other N", "most ports", a
 * summary that adds a count, "daily" read off dates, a decision table with no catch-all. Two second readers found those
 * invitations by hand on 2026-12-10; this finds most of them for $0, before a reader is needed.
 *
 * WHAT IT READS (agent-facing text that can make an agent state numbers):
 *   - every `promptText` in scripts/seed-operational-prompts.ts and scripts/seed-security-demo-prompts.ts (parsed with the
 *     TypeScript compiler API — those seeds run their main() on import, so they are never required);
 *   - every protocol body in PROTOCOLS (scripts/seed-protocol-prompts.ts, import-safe);
 *   - report briefs: cline_docs/reviews/** /BRIEF-*.md.
 *
 * WHAT IT FLAGS, per line (a line that states a prohibition — never / no / do not / forbid / banned / not computed — is a
 * RULE line and is not flagged):
 *   count       "how many", "number of", "count of", "total number", "<N>"-style placeholders, "N of M"
 *   superlative most / least / highest / lowest / largest / widest / top N / rank
 *   ratio       percent / percentage / ratio / average / "<x>%"
 *   cadence     daily / weekly / nightly / hourly / every other day
 * and per text:
 *   summary-no-restate  a Summary heading with no "restate" within the next 8 lines
 *   table-no-catchall   a decision-rule table (rows "| R<n>") with no catch-all row ("no rule matched" / "otherwise" / "none of")
 *   numbers-rule        whether the text carries a numbers rule at all ("returned field", "never count", "not computed",
 *                       "quote" + "count") — a text with invitations and no rule is the highest-risk shape.
 *
 * Precision is deliberately modest: this is a reading aid. A flagged line is a question for the author ("is this a value a
 * call returns, or one the agent must form?"), not a defect. Usage: npm run report:number-invitations [-- --verbose]
 */
import * as ts from 'typescript';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const ROOT = join(__dirname, '..');
const VERBOSE = process.argv.includes('--verbose');

type Text = { source: string; name: string; body: string };

/** promptText of every object literal that has `name` + `promptText` (string or template literal; substitutions kept as ${…}). */
function promptsFromSeed(file: string): Text[] {
  const src = readFileSync(join(ROOT, file), 'utf8');
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const out: Text[] = [];
  const textOf = (e: ts.Expression): string | null => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isTemplateExpression(e)) return e.getText(sf).slice(1, -1);
    return null;
  };
  const visit = (n: ts.Node) => {
    if (ts.isObjectLiteralExpression(n)) {
      let name: string | null = null; let body: string | null = null;
      for (const p of n.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isIdentifier(p.name)) continue;
        if (p.name.text === 'name') name = textOf(p.initializer);
        if (p.name.text === 'promptText') body = textOf(p.initializer);
      }
      if (name && body) out.push({ source: file, name, body });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

function protocols(): Text[] {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PROTOCOLS } = require('./seed-protocol-prompts');
  return (PROTOCOLS as Array<{ name: string; promptText?: string; content?: string; body?: string }>)
    .map(p => ({ source: 'scripts/seed-protocol-prompts.ts', name: p.name, body: String(p.promptText ?? p.content ?? p.body ?? '') }))
    .filter(t => t.body.length > 0);
}

function briefs(): Text[] {
  const out: Text[] = [];
  const walk = (dir: string) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/^BRIEF-.*\.md$/.test(e)) out.push({ source: relative(ROOT, p), name: e, body: readFileSync(p, 'utf8') });
    }
  };
  walk(join(ROOT, 'cline_docs/reviews'));
  return out;
}

const RULE_LINE = /\b(never|no|not|don't|do not|forbid|forbidden|banned|must not|not computed|without)\b/i;
const CLASSES: Array<[string, RegExp]> = [
  ['count', /\bhow many\b|\bnumber of\b|\bcount of\b|\btotal number\b|<\s*(n|N|count|number|k|t|a|b|c|q|r|u|m)\s*>|\bN of M\b/],
  ['superlative', /\b(most|least|highest|lowest|largest|smallest|widest|biggest|top \d+|top-\d+|ranked|ranking)\b/i],
  ['ratio', /\bpercent(age)?\b|\bratio\b|\baverage\b|<[a-z]+>\s*%/i],
  ['cadence', /\b(daily|weekly|nightly|hourly|every other day)\b/i],
];

type Finding = { cls: string; line: number; text: string };

function scan(t: Text) {
  const lines = t.body.split('\n');
  const findings: Finding[] = [];
  lines.forEach((l, i) => {
    if (RULE_LINE.test(l)) return;
    for (const [cls, re] of CLASSES) if (re.test(l)) findings.push({ cls, line: i + 1, text: l.trim().slice(0, 140) });
  });
  const textFlags: string[] = [];
  lines.forEach((l, i) => {
    if (/^#{1,4}\s.*summary/i.test(l) || /^\s*[-*]\s*\*?\*?(email[- ]ready )?summary\b/i.test(l)) {
      const window = lines.slice(i, i + 9).join('\n');
      if (!/restat/i.test(window)) textFlags.push(`summary-no-restate (line ${i + 1})`);
    }
  });
  const ruleRows = lines.filter(l => /^\|\s*R\d+\b/.test(l));
  if (ruleRows.length > 0 && !/no rule matched|otherwise|none of r?\d|catch-all/i.test(t.body)) textFlags.push(`table-no-catchall (${ruleRows.length} rule rows)`);
  const hasRule = /returned field|never count|not computed|quote, never count|every number .* (field|returned)/i.test(t.body);
  return { findings, textFlags, hasRule };
}

const texts = [
  ...promptsFromSeed('scripts/seed-operational-prompts.ts'),
  ...promptsFromSeed('scripts/seed-security-demo-prompts.ts'),
  ...protocols(),
  ...briefs(),
];

const rows = texts.map(t => ({ t, ...scan(t) }))
  .map(r => ({ ...r, score: r.findings.length + 3 * r.textFlags.length + (r.hasRule ? 0 : r.findings.length) }))
  .sort((a, b) => b.score - a.score);

console.log(`NUMBER-INVITATION-LINT — ${texts.length} agent-facing texts (report only; exit 0)\n`);
console.log('score | count sup ratio cad | rule | flags | text');
for (const r of rows) {
  const c = (k: string) => r.findings.filter(f => f.cls === k).length;
  console.log(`${String(r.score).padStart(5)} | ${String(c('count')).padStart(5)} ${String(c('superlative')).padStart(3)} ${String(c('ratio')).padStart(5)} ${String(c('cadence')).padStart(3)} | ${r.hasRule ? 'yes ' : 'NO  '} | ${r.textFlags.join('; ') || '-'} | ${r.t.name}  (${r.t.source})`);
  if (VERBOSE) for (const f of r.findings) console.log(`        ${f.cls.padEnd(11)} L${f.line}: ${f.text}`);
}
process.exit(0);
