#!/usr/bin/env ts-node
/**
 * TEST (build-failing): every `.callTool(` under lib/ routes through the ONE aggregate module or says why it does not
 * (HUB-COMPUTE-SERVICE, DESIGN-v0.2 §3, BC-F1). A call site must carry, on its line or within the 6 lines above it, either
 *   // aggregate-site: <fn> — <how>      where <fn>( is called elsewhere in the same file, or
 *   // aggregate-exempt: <reason>        with a reason of at least 20 characters.
 * A new upstream call that hands a response onward without one of these fails the battery, so a fourth call site can never
 * silently return raw where an aggregate was asked for.
 *
 * Run: npm run test:aggregate-callsite-coverage
 */
import * as fs from 'fs';
import * as path from 'path';

const ROOT = path.resolve(__dirname, '..');
const CALL_RE = /\.callTool\(/;
const SITE_RE = /\/\/\s*aggregate-site:\s*([A-Za-z_$][\w$]*)\b/;
const EXEMPT_RE = /\/\/\s*aggregate-exempt:\s*(.{20,})$/;

export function uncoveredCallSites(file: string, src: string): string[] {
  const lines = src.split('\n');
  const out: string[] = [];
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (!CALL_RE.test(code)) return;
    if (/^\s*\*/.test(line)) return; // a JSDoc line
    const window = lines.slice(Math.max(0, i - 6), i + 1);
    const exempt = window.some((l) => EXEMPT_RE.test(l.trim()));
    const site = window.map((l) => SITE_RE.exec(l)).find(Boolean);
    const siteOk = !!site && new RegExp(`\\b${site[1].replace(/\$/g, '\\$')}\\(`).test(src.replace(/\/\/.*$/gm, ''));
    if (!exempt && !siteOk) out.push(`${file}:${i + 1}`);
  });
  return out;
}

function walk(dir: string, acc: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(js|ts|tsx)$/.test(e.name) && !/\.d\.ts$/.test(e.name)) acc.push(p);
  }
  return acc;
}

let failed = 0;
const fail = (m: string) => { failed++; console.log(`  ❌ ${m}`); };
const pass = (m: string) => console.log(`  ✅ ${m}`);

// Negative controls first: the scanner must flag an unmarked site and an empty reason, and accept the two marker forms.
const unmarked = uncoveredCallSites('x.js', 'const r = await client.callTool({ name: t });\n');
const tooShort = uncoveredCallSites('x.js', '// aggregate-exempt: short\nconst r = await client.callTool({ name: t });\n');
const phantom = uncoveredCallSites('x.js', '// aggregate-site: notDefined — x\nconst r = await client.callTool({ name: t });\n');
const goodExempt = uncoveredCallSites('x.js', '// aggregate-exempt: an external server that has no aggregate parameter\nconst r = await client.callTool({});\n');
const goodSite = uncoveredCallSites('x.js', '// aggregate-site: finishIt — below\nconst r = await client.callTool({});\nfinishIt(r);\n');
(unmarked.length === 1 ? pass : fail)('NEG: an unmarked callTool( is flagged');
(tooShort.length === 1 ? pass : fail)('NEG: an exempt marker with a reason under 20 characters is flagged');
(phantom.length === 1 ? pass : fail)('NEG: an aggregate-site marker naming a function the file never calls is flagged');
(goodExempt.length === 0 && goodSite.length === 0 ? pass : fail)('both marker forms are accepted');

const files = walk(path.join(ROOT, 'lib'));
let sites = 0;
const bad: string[] = [];
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  if (!CALL_RE.test(src)) continue;
  const rel = path.relative(ROOT, f);
  sites += src.split('\n').filter((l) => CALL_RE.test(l.replace(/\/\/.*$/, '')) && !/^\s*\*/.test(l)).length;
  bad.push(...uncoveredCallSites(rel, src));
}
(sites >= 7 ? pass : fail)(`found ${sites} callTool( sites under lib/ (7 at 2026-12-10: 2 aggregate sites, 5 exempt)`);
if (bad.length) fail(`unmarked callTool( sites: ${bad.join(', ')}`); else pass('every callTool( under lib/ is an aggregate site or carries a reasoned aggregate-exempt marker');

console.log(`\n${failed === 0 ? '✅' : '❌'} aggregate call-site coverage: ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
