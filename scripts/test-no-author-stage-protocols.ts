#!/usr/bin/env ts-node
/**
 * test:no-author-stage-protocols — PROGRAM-GATE-FACTS-ON-REPORT-RUNS (2026-12-05).
 *
 * The lean card prints `not checked — …` in place of the stored containment / rollback word on runs of a protocol whose
 * pipelines have NO Author stage by design (and no program parent, no interface contract). Which protocols those are is
 * declared ONCE, on the seed's required `noAuthorStageByDesign` field; the plain-JS card renderer carries a mirror.
 *
 *  N1  the runtime mirror `NO_AUTHOR_STAGE_PROTOCOLS` (lean-card-facts.js) EQUALS the seed's TRUE set (non-deprecated rows);
 *  N2  CLOSED LIST: that set is exactly ['artifact-synthesis-protocol'] — adding one is a panel decision, so this pin is meant to
 *      go red and send the editor to cline_docs/reviews/program-gate-facts-report-runs-2026-12-05/;
 *  N3  every seed protocol declares the field as a boolean (a parse of 0 rows would read as clean, so the row count is pinned);
 *  N4  no role the listed protocol's template seed declares matches the platform's Author detector (`/author/i` on the role,
 *      `derivation-containment-enrichment.ts`, `AUTHOR_LEAF_ROLE_RE`) — "no Author stage by design" stays TRUE of its roster.
 *
 * Run: npm run test:no-author-stage-protocols
 */
/* eslint-disable @typescript-eslint/no-var-requires */
import * as fs from 'fs';
import * as path from 'path';
import { AUTHOR_LEAF_ROLE_RE } from '../lib/agents/harness/rollback-containment';

const { NO_AUTHOR_STAGE_PROTOCOLS } = require('../lib/mcp/server/tools/advanced/lean-card-facts');
const { PROTOCOLS } = require('./seed-protocol-prompts') as {
  PROTOCOLS: Array<{ name: string; noAuthorStageByDesign: unknown; status?: string }>;
};

let passed = 0, failed = 0;
const ok = (c: boolean, m: string, d?: string) => {
  if (c) { passed++; console.log(`  ✅ ${m}`); } else { failed++; console.log(`  ❌ ${m}${d ? ` — ${d}` : ''}`); }
};

console.log('\n🧾 no-Author-stage protocols (report-card scope)\n');

const live = PROTOCOLS.filter((p) => p.status !== 'DEPRECATED');
ok(PROTOCOLS.length >= 10, `N3a parsed ${PROTOCOLS.length} seed protocols`);
const notBool = PROTOCOLS.filter((p) => typeof p.noAuthorStageByDesign !== 'boolean').map((p) => p.name);
ok(notBool.length === 0, 'N3b every seed protocol declares noAuthorStageByDesign as a boolean', notBool.join(', '));

const seedTrue = live.filter((p) => p.noAuthorStageByDesign === true).map((p) => p.name).sort();
const mirror = [...NO_AUTHOR_STAGE_PROTOCOLS].sort();
ok(JSON.stringify(seedTrue) === JSON.stringify(mirror), 'N1 runtime mirror equals the seed TRUE set', `seed ${JSON.stringify(seedTrue)} vs mirror ${JSON.stringify(mirror)}`);
ok(JSON.stringify(seedTrue) === JSON.stringify(['artifact-synthesis-protocol']), 'N2 CLOSED LIST is exactly artifact-synthesis-protocol', JSON.stringify(seedTrue));
const deprecatedTrue = PROTOCOLS.filter((p) => p.status === 'DEPRECATED' && p.noAuthorStageByDesign === true).map((p) => p.name);
ok(deprecatedTrue.length === 0, 'N2b no DEPRECATED row declares TRUE', deprecatedTrue.join(', '));

// N4 — the listed protocol's roster (the template seed declares each role as `defaultRole: '<role>'`).
const tplSrc = fs.readFileSync(path.join(__dirname, 'seed-artifact-synthesis-templates.ts'), 'utf8');
const roles = [...tplSrc.matchAll(/defaultRole:\s*'([^']+)'/g)].map((m) => m[1]);
ok(roles.length >= 4, `N4a parsed ${roles.length} artifact-synthesis template roles (${[...new Set(roles)].join(', ')})`);
const authorish = roles.filter((r) => AUTHOR_LEAF_ROLE_RE.test(r) || r.toLowerCase().includes('author'));
ok(authorish.length === 0, 'N4b no artifact-synthesis role matches the Author detector', authorish.join(', '));
ok(AUTHOR_LEAF_ROLE_RE.test('config_change_author'), 'N4c negative control: the detector does match a real Author role');

console.log(`\n${failed === 0 ? '✅' : '❌'} no-author-stage protocols: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
