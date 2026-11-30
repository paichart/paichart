#!/usr/bin/env ts-node
/**
 * Validation-shape contract (2026-08-04).
 *
 * WHY THIS EXISTS. Across Runs 21-24, five of eight pipeline legs were gated `needs-revision` by their
 * own reviewers for writing PROSE where a validation step needs a literal expected output. The agents
 * are capable of the literal form — Run 24 produced it and both legs passed. The variance tracked the
 * SHAPE they chose:
 *
 *   Run 23 (rejected, 78): a markdown table, `| Step | Command | Expected Output |`, whose narrow cell
 *                          invited "Interface is UP, IP assigned, line protocol UP".
 *   Run 24 (approved, 92): fenced blocks, one per command, with the literal device output per device.
 *
 * So the contract now specifies the shape, in all four domain protocols, identically (extended to the
 * observability-config-protocol at its 1.0.0 birth, 2026-09-10 — carried from the first seed, not
 * retrofitted). This suite pins that they all carry it and that they have not drifted apart — four
 * copies of a rule is four chances for two of them to be right.
 *
 * ⚠️ THIS IS A BET, and it is recorded as one in
 * `cline_docs/follow-ups/validation-text-uncontained-2026-08-02.md` §10: shape beats instruction. The
 * baseline is 5 of 8 legs. It needs a before/after measurement, not an assumption that it worked.
 */
import * as fs from 'fs';
import * as path from 'path';

const SEED = fs.readFileSync(
  path.join(__dirname, '..', 'scripts', 'seed-protocol-prompts.ts'), 'utf-8');

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`✅ ${name}`); passed++; }
  catch (e) { console.error(`❌ ${name}\n   ${e instanceof Error ? e.message : e}`); failed++; }
}
function assert(cond: boolean, msg: string) { if (!cond) throw new Error(msg); }

const SHAPE_ANCHOR = 'REQUIRED SHAPE (2026-08-04, measured)';
const TABLE_BAN = 'Do NOT put validation in a markdown table';

console.log('🧾 Validation-shape contract\n');

// 2026-09-15: the clause is now ONE shared const interpolated into the four domain protocols
// (panel: witnessed-rendering-obligation-2026-09-14). So "4 copies, identical" is the WRONG property
// to assert — it is true by construction and therefore vacuous. What must be pinned instead is
// REACHABILITY: exactly one definition, and every domain protocol still receiving it. The old
// byte-equality test would have caught NONE of the three live defects that motivated the extraction.
const CLAUSE_REF = '${VALIDATION_SHAPE_CLAUSE}';
const DOMAIN_PROTOCOL_CONSTS = [
  'PIPELINE_PROVISIONING_PROTOCOL',
  'PIPELINE_KUBERNETES_GITOPS_PROTOCOL',
  'PIPELINE_TERRAFORM_IAC_PROTOCOL',
  'PIPELINE_OBSERVABILITY_CONFIG_PROTOCOL',
];

test('the shape clause has exactly ONE definition — no copy has been re-inlined', () => {
  const defs = SEED.split('const VALIDATION_SHAPE_CLAUSE').length - 1;
  assert(defs === 1, `expected exactly 1 definition of the clause, found ${defs}`);
  const anchors = SEED.split(SHAPE_ANCHOR).length - 1;
  assert(anchors === 1,
    `the clause anchor appears ${anchors}× in source; it must appear ONCE (inside the const). ` +
    'A second occurrence means a domain has re-inlined its own copy — which is how the copies ' +
    'drifted before: only network carried the third sanctioned shape, so the same author behaviour ' +
    'was approved in one domain and blocked in another.');
});

test('all FOUR domain protocols still RECEIVE the shape clause', () => {
  const n = SEED.split(CLAUSE_REF).length - 1;
  assert(n === 4, `expected 4 interpolations of the shared clause, found ${n}`);
  // Reachability, not just a count: each named domain protocol body must contain the interpolation.
  for (const name of DOMAIN_PROTOCOL_CONSTS) {
    const start = SEED.indexOf(`const ${name} = \``);
    assert(start > -1, `${name} not found — rename? the reachability check is now blind`);
    const end = SEED.indexOf('\nconst ', start + 10);
    const body = SEED.slice(start, end === -1 ? undefined : end);
    assert(body.includes(CLAUSE_REF),
      `${name} does NOT receive the shared shape clause — that domain silently gets a weaker rule, ` +
      'which is exactly the state this extraction was done to end.');
  }
});

test('the clause FORBIDS the table form — the shape that invited the prose', () => {
  const n = SEED.split(TABLE_BAN).length - 1;
  assert(n === 1, `expected the table prohibition once (in the shared const), found ${n}`);
});

test('the remedy LADDER is intact — replace before drop, and unwitnessed is not a drop', () => {
  // The pre-2026-09-15 tail offered only "replace it with one you can, or drop it", which conflated
  // two different absences: a check that does not exist (drop is right) and one that exists but was
  // never witnessed (dropping it loses real coverage). It also offered DROP as a peer of REPLACE.
  assert(SEED.includes('REPLACE** the command with one whose output you CAN quote'),
    'the REPLACE rung is gone — it is the FIRST remedy and the one authors skip (a terraform leg used ' +
    '-no-color to make one step quotable and did not apply the same move to the next)');
  assert(SEED.includes('never a drop, because dropping it loses real coverage'),
    'the drop/unwitnessed distinction is gone — without it an author drops a runnable check to comply');
  assert(SEED.includes('nobody has yet observed'),
    'the unwitnessed-output rung is gone; the honest answer becomes unsayable again');
});

test('the clause ADDRESSES THE REVIEWER — the half R13 missed', () => {
  // R13 (2026-08-27) was a REVIEWER blocking a compliant author. Its entire remedy landed on the
  // author side, so as shipped it did not prevent R13 — which recurred 2026-09-14 in terraform.
  // The permission must reach the party that blocks, or extraction alone ships the failure intact.
  assert(SEED.includes('addressed to you as well'),
    'the reviewer-addressed paragraph is gone — a permission addressed only to the author is read by ' +
    'the reviewer as nothing at all, and the role-neutral text below it says "literal or drop"');
  assert(SEED.includes('judge the stated REASON, not the absence of a literal'),
    'the reviewer disposition is gone — what to ACCEPT, not merely what to reject');
  assert(SEED.includes('licenses nothing'),
    'the licensing deferral is gone — without it this clause would sanction the shape in domains ' +
    'whose protocol sanctions none (terraform/k8s renderings ARE obtainable pre-apply, so a blanket ' +
    'sanction converts a CORRECT block into a pass)');
});

test('the clause demands LITERAL output and names the failure it replaces', () => {
  assert(SEED.includes('the LITERAL text the tool or device returns'),
    'the "literal text" requirement is gone — without it "expected output" readmits description');
  // Pins the PROPERTY (a defined move exists when the literal is impossible), not the old phrasing.
  // The 2026-09-15 rewrite replaced "replace it with one you can, or drop it" with a three-rung
  // ladder; an assertion on the old words would have failed for a correct change — and this one
  // did exactly that, which is how it was found. The rungs themselves are pinned by the ladder test.
  assert(SEED.includes('not deterministic AS WRITTEN') && SEED.includes('do NOT describe it in prose'),
    'the fallback instruction is gone: without a defined move for a step whose output cannot be ' +
    'quoted, the author has nothing to do but write prose — the defect this whole clause exists to remove');
});

test('the clause ships NO worked values — a shape example must not seed a value', () => {
  // VT-12 D2/D3: a stated expected value propagates through tiers as if observed. The example is
  // placeholders only. This asserts the illustration carries no address from the rig's pool.
  const i = SEED.indexOf(SHAPE_ANCHOR);
  const clause = SEED.slice(i, i + 900);
  assert(!/10\.99\.\d+\.\d+/.test(clause),
    'the shape example contains a real pool address — it will be copied as an expected value');
  assert(clause.includes('<the exact command>') && clause.includes('character for character'),
    'the placeholder illustration is gone; without it "one fenced block per command" is under-specified');
});

test('network (f2): a package that changes no device points to the value lane; the observed/applied carve-out survives', () => {
  // X29 (2026-09-28, Program Run 4 FABRIC) wrote a ~2.6K paragraph for VALUE-PRODUCING network packages (validate by printed
  // literal, never by restated conclusion). The value lane (network-derivation, 2026-10-02) took that work: 1 use in 33 np legs
  // since, none after 2026-10-04 (obligation audit A7). Owner 2026-11-28 decision 12: CUT (f2) to a one-sentence pointer to the
  // value lane (network-provisioning 1.28.0, Track C). Pinned per PROPERTY, and scoped to the network body.
  const start = SEED.indexOf('const PIPELINE_PROVISIONING_PROTOCOL = `');
  const end = SEED.indexOf('\nconst ', start + 10);
  const body = SEED.slice(start, end);
  assert(body.includes('(f2) **A package that changes no device belongs to the value lane**'),
    'the (f2) pointer is gone — a standalone network leg that changes no device has no rule left');
  assert(body.includes("network-derivation protocol's work"),
    'the (f2) pointer no longer names the value lane it points to');
  assert(!body.includes('A VALUE-PRODUCING package'),
    'the cut (f2) paragraph is back — the value lane owns value-producing work since 2026-10-02');
  assert(body.includes('is a claim, not a conclusion, and belongs in the package'),
    'the observed/applied carve-out is gone — without it a contract "must report" obligation collides with (f) ' +
    '(2026-09-26: a marker interpretation was blocked together with the restated derivation it sat beside)');
  // WARNINGS-INVISIBLE batch 2 (network 1.21.0): the Reviewer half of the carve-out.
  assert(body.includes('never label or block it as one'),
    'the reviewer is no longer told an observed/applied report is not a conclusion (neither a block nor a restated-conclusion label)');
  // (f) itself must survive — (f2) sharpens it, never replaces it.
  assert(body.includes('Do NOT restate, summarize, or carry forward the design\'s containment CONCLUSION'),
    'clause (f) is gone — the (f2) pointer leans on (f) and is meaningless without it');
  for (const other of ['PIPELINE_KUBERNETES_GITOPS_PROTOCOL', 'PIPELINE_TERRAFORM_IAC_PROTOCOL', 'PIPELINE_OBSERVABILITY_CONFIG_PROTOCOL']) {
    const s = SEED.indexOf(`const ${other} = \``);
    const e = SEED.indexOf('\nconst ', s + 10);
    assert(s > -1 && !SEED.slice(s, e).includes('(f2)'),
      `${other} carries (f2) — its legs do not publish derived values without a change, and "(f2)" names a clause that domain does not have`);
  }
  const entry = SEED.indexOf(`name: 'network-provisioning-protocol'`);
  const versionLine = SEED.slice(entry).match(/version: '(\d+\.\d+\.\d+)',(.*)/);
  assert(!!versionLine && versionLine[2].includes('X29'),
    'the network changelog no longer records X29 — a later bump erased history instead of appending "Prior: …"');
});

test('every domain protocol that carries the rule was VERSION-BUMPED with it', () => {
  // A protocol edited without a bump ships silently and cannot be correlated with a run.
  //
  // 2026-08-11 REWRITE — the original pinned exact version literals ("1.2.4", two "1.0.5"s),
  // which (a) broke on the next LEGITIMATE bump (the protocol-obligation-audit batch: this exact
  // test blocked that deploy), and (b) was not even anchored: the "1.2.4" it found belonged to an
  // UNRELATED prompt row by the time it fired. Assert the durable intent instead: each domain
  // protocol entry's version CHANGELOG still carries the shape-rule entry — later bumps must
  // append history ("Prior: …"), never erase it.
  for (const name of ['network-provisioning-protocol', 'kubernetes-gitops-protocol', 'terraform-iac-protocol', 'observability-config-protocol']) {
    const entry = SEED.indexOf(`name: '${name}'`);
    assert(entry !== -1, `${name} entry not found in PROTOCOLS[]`);
    const versionLine = SEED.slice(entry).match(/version: '(\d+\.\d+\.\d+)',(.*)/);
    assert(!!versionLine, `${name} has no version line after its name field`);
    assert(versionLine![2].includes('VALIDATION SHAPE'),
      `${name} version changelog no longer records the shape rule — a bump erased history instead of appending "Prior: …"`);
  }
});

// ── Mode 7 (pattern (h) batch 3, 2026-10-04): a deferral needs its referent ─────────────────────────
// `config_change_author` defers the non-literal shape to "your active protocol" (since batch 3: "Where your
// active protocol defines a shape for that step … Where it defines none …"). A deferral is half an
// obligation: every protocol the role reads must DEFINE the shape or SAY it sanctions none, or the author
// guesses (k8s, three rounds 2026-09-17/18/19) and reviewers split on identical steps (terraform, 09-22 vs
// 10-01). PROSE-OBLIGATION-COVERAGE mode 7 names this pairing check; this is it.
// ⚠️ NOT vacuous by construction (REVIEW-B3-execution-facts §3c): the population is DERIVED (every
// protocol const that interpolates the shared clause), and each body is searched WITHOUT the shared clause
// (its "Where your protocol sanctions no such shape" would satisfy every domain) and WITHOUT the PROTOCOLS[]
// version comments (two changelogs already say "sanctions no shape"). Proven RED at 0d981e15 for
// terraform-iac and observability-config, GREEN after batch 3.

/** Every `const NAME = \`…\`` template-literal body in the seed (backtick-escaped source text). */
function protocolBodies(): Map<string, string> {
  const out = new Map<string, string>();
  const re = /^const ([A-Z_0-9]+) = `/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(SEED))) {
    const start = m.index + m[0].length;
    const end = SEED.indexOf('\n`;', start);
    if (end > start) out.set(m[1], SEED.slice(start, end));
  }
  return out;
}
const BODIES = protocolBodies();
const SHAPE_DOMAINS = [...BODIES].filter(([, b]) => b.includes(CLAUSE_REF)).map(([n]) => n);
const DEFINES_A_SHAPE = ['SANCTIONED SHAPE — PRESENCE ASSERTION', 'comparison/presence shape THIS protocol sanctions'];
const SANCTIONS_NONE = 'sanctions no presence-assertion or comparison shape';

test('mode 7: every protocol the shape clause defers to DEFINES its shape or SAYS it sanctions none', () => {
  assert(SHAPE_DOMAINS.length >= 4,
    `only ${SHAPE_DOMAINS.length} protocol(s) interpolate the shared clause — the population derivation is broken, so this check is blind`);
  const silent: string[] = [];
  for (const name of SHAPE_DOMAINS) {
    const own = BODIES.get(name)!.split(CLAUSE_REF).join('');
    const ok = DEFINES_A_SHAPE.some((p) => own.includes(p)) || own.includes(SANCTIONS_NONE);
    if (!ok) silent.push(name);
  }
  assert(silent.length === 0,
    `${silent.join(', ')} neither define a non-literal shape nor state they sanction none — the role's deferral ` +
    '"Where your active protocol defines a shape" then has no referent there, and author and reviewer each guess');
});

// A protocol may QUOTE its bound role ("That guidance permits you … to \"…\""). When the role sentence is later
// changed, the quote silently describes a role that no longer exists (batch 3 item 2 did exactly that to k8s).
// Every quoted role sentence must still occur in some ROLE_GUIDANCE_LIBRARY entry, or be a NAMED, COUNTED
// exception pointing at the register — never a silent skip (the 2026-08-08 grep-audit root cause).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { ROLE_GUIDANCE_LIBRARY } = require('../lib/services/agentTemplateBuilder/pAIchartUniversalTemplate') as { ROLE_GUIDANCE_LIBRARY: Record<string, string> };
const norm = (s: string) => s.replace(/\\`/g, '`').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
const ROLE_TEXT = Object.values(ROLE_GUIDANCE_LIBRARY).map(norm).join('\n');
// Emptied 2026-11-29 (Track C text, kubernetes-gitops 1.20.0, audit F-B3-2): k8s no longer quotes the retired
// config_change_author grant — it states that the role defers to the protocol. Kept as the named, counted mechanism.
const KNOWN_STALE_ROLE_QUOTES: Record<string, Record<string, string>> = {};

const ROLE_QUOTE_RE = /guidance[^"\n]{0,200}"([^"\n]{30,})"/g;
test('a role sentence a protocol QUOTES still exists in the role (or is a named, counted exception)', () => {
  let quotes = 0, suppressed = 0;
  const stale: string[] = [], unused: string[] = [];
  for (const [name, body] of BODIES) {
    if (!/PROTOCOL$/.test(name)) continue;
    const allowed = KNOWN_STALE_ROLE_QUOTES[name] ?? {};
    const seen = new Set<string>();
    for (const m of body.matchAll(ROLE_QUOTE_RE)) {
      const q = norm(m[1]);
      quotes++;
      seen.add(q);
      if (ROLE_TEXT.includes(q)) continue;
      if (allowed[q]) { suppressed++; continue; }
      stale.push(`${name}: "${q.slice(0, 90)}…"`);
    }
    for (const q of Object.keys(allowed)) {
      if (!seen.has(q)) unused.push(`${name}: no longer quotes "${q.slice(0, 60)}…" — delete the exception`);
      else if (ROLE_TEXT.includes(q)) unused.push(`${name}: "${q.slice(0, 60)}…" exists in the role again — delete the exception`);
    }
  }
  console.log(`   (${quotes} quoted role sentence(s); ${suppressed} named stale-quote exception(s) — see KNOWN_STALE_ROLE_QUOTES)`);
  // Non-vacuity: since kubernetes-gitops 1.20.0 (2026-11-29, F-B3-2) NO protocol quotes its role (state a property, never quote a
  // role), so the corpus count is legitimately 0. Prove instead that the extractor still SEES a quote, on a planted fixture.
  const planted = 'That guidance permits you to "specify the COMPARISON to perform instead of the output to expect" here.';
  assert([...planted.matchAll(ROLE_QUOTE_RE)].length === 1, 'the extraction regex no longer sees a planted role quote — it is blind');
  assert(stale.length === 0, `protocol quotes a role sentence the role no longer contains:\n   ${stale.join('\n   ')}`);
  assert(unused.length === 0, `stale exception(s):\n   ${unused.join('\n   ')}`);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
