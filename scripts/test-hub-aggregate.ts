#!/usr/bin/env ts-node
/**
 * TEST: the hub aggregate module (HUB-COMPUTE-SERVICE slice S1) — lib/mcp/server/utils/aggregate-spec.js.
 * Design: cline_docs/reviews/hub-compute-service-2026-12-08/DESIGN-v0.2.md §4.3, §5, §6, §7, §8.1, §12 (module tests).
 *
 * Pure: no database, no network. Every op and limit in both directions; the run-3 known answer (InternetDB `recorded`: 5 of 9,
 * never 4); real response shapes (abuseipdb twins, greynoise / internetdb one text item, cloudflare nested [*]); R10 on copied
 * values, one case per key family; adversarial timing pins; the printed-envelope measure and the row budget at the real nesting.
 *
 * Mutation check: `AGGREGATE_MODULE=<path to a mutated copy> npm run test:hub-aggregate` must FAIL for each recorded mutant
 * (summing countDistinct in `rest`, dropping the `missing` flag, reading both twins). See the S1 commit message for the runs.
 *
 * Run: npm run test:hub-aggregate
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://t:t@localhost:5432/t';
import * as path from 'path';

const A = require(process.env.AGGREGATE_MODULE ? path.resolve(process.env.AGGREGATE_MODULE) : '../lib/mcp/server/utils/aggregate-spec');

let passed = 0;
let failed = 0;
function ok(cond: unknown, msg: string) {
  if (cond) { passed++; console.log(`  ✅ ${msg}`); } else { failed++; console.log(`  ❌ ${msg}`); }
}
function section(t: string) { console.log(`\n── ${t}`); }

const spec = (s: unknown) => {
  const v = A.validateAggregateSpec(s);
  if (!v.ok) throw new Error(`fixture spec invalid: ${v.message}`);
  return v.spec;
};
const text = (payload: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] });
const run = (raw: unknown, s: unknown, opts: Record<string, unknown> = {}) => A.aggregateCallResult(raw, spec(s), { serviceName: 'test-service', ...opts });

// ── Fixtures in the real shapes ──────────────────────────────────────────────────────────────────────────────────────
// InternetDB (services/internetdb-service): one text item `{ results: Lookup[], budget: {...} }`. Run 3's population: 9 IPs,
// 5 with `recorded: true` (LAB-RESULT-L-SYN-W1: the "4 of 9" was born in hand-off prose). Documentation-range IPs only.
const IDB_IPS = ['192.0.2.10', '192.0.2.11', '198.51.100.7', '198.51.100.8', '203.0.113.5', '203.0.113.6', '203.0.113.7', '192.0.2.99', '198.51.100.200'];
const IDB_RECORDED = [true, false, true, true, false, true, false, true, false]; // 5 true of 9
const internetdb = text({
  results: IDB_IPS.map((ip, i) => ({
    ip, checked: true, recorded: IDB_RECORDED[i], ports: IDB_RECORDED[i] ? [22, 443] : [], vulns: [], tags: i === 0 ? ['cloud'] : [],
    cpes: [], hostnames: [], source: 'shodan-internetdb', fromCache: i % 2 === 0, fetchedAt: '2026-12-08T03:00:00.000Z',
  })),
  budget: { hourlyLimit: 100, usedThisHour: 9, cached: 4 },
});
// GreyNoise: one text item `{ results, budget }`, per-IP classification and ASN-like fields.
const greynoise = text({
  results: [
    { ip: '192.0.2.10', checked: true, noise: true, riot: false, classification: 'malicious', name: 'unknown', asn: 'AS396982' },
    { ip: '192.0.2.11', checked: true, noise: true, riot: false, classification: 'malicious', name: 'unknown', asn: 'AS396982' },
    { ip: '198.51.100.7', checked: true, noise: true, riot: false, classification: 'benign', name: 'Shodan', asn: 'AS10439' },
    { ip: '198.51.100.8', checked: true, noise: false, riot: false, classification: 'unknown', name: 'unknown', asn: 'AS14061' },
    { ip: '203.0.113.5', checked: false, reason: 'hourly-limit-reached' },
  ],
  budget: { dailyLimit: 50, usedToday: 4 },
});
// abuseipdb (FastMCP): BOTH twins. structuredContent wraps a non-object return as { result: … }; the text is the bare list.
const abuseList = [
  { ipAddress: '192.0.2.10', abuseConfidenceScore: 100, countryCode: 'US', totalReports: 51 },
  { ipAddress: '192.0.2.11', abuseConfidenceScore: 7, countryCode: 'NL', totalReports: 2 },
  { ipAddress: '198.51.100.7', abuseConfidenceScore: 0, countryCode: 'US', totalReports: 0 },
];
const abuseipdb = { content: [{ type: 'text', text: JSON.stringify(abuseList) }], structuredContent: { result: abuseList } };
// cloudflare-service `execute`-like nested shape: data.zones[*].events[*].
const cloudflare = text({
  success: true,
  data: {
    total: 6, hasMore: false,
    zones: [
      { zone: 'example.com', events: [{ rule: 'r1', ip: '192.0.2.10', action: 'block' }, { rule: 'r1', ip: '192.0.2.11', action: 'block' }, { rule: 'r2', ip: '192.0.2.10', action: 'challenge' }] },
      { zone: 'example.org', events: [{ rule: 'r2', ip: '198.51.100.7', action: 'block' }, { rule: 'r3', ip: '192.0.2.10', action: 'log' }, { rule: 'r1', ip: '203.0.113.5', action: 'block' }] },
    ],
  },
});

// ── 1. Known answer ──────────────────────────────────────────────────────────────────────────────────────────────────
section('1. Known answer — run 3 InternetDB `recorded`');
{
  const r = run(internetdb, { from: 'results[*]', where: [{ field: 'recorded', op: 'eq', value: true }], metrics: { ips: 'countDistinct:ip' } });
  ok(r.outcome === 'ok', 'aggregates');
  ok(r.body.aggregate.totals.inputItems === 9, 'inputItems 9');
  ok(r.body.aggregate.totals.matchedItems === 5, 'matchedItems 5 (recorded:true) — never 4');
  ok(r.body.aggregate.totals.ips === 5, 'countDistinct:ip over recorded:true = 5');
  const g = run(internetdb, { from: 'results', groupBy: ['recorded'], metrics: { ips: 'countDistinct:ip' }, sort: { by: 'recorded', dir: 'desc' } });
  const t = g.body.aggregate.rows.find((x: any) => x.recorded === true);
  const f = g.body.aggregate.rows.find((x: any) => x.recorded === false);
  ok(t && t.ips === 5 && f && f.ips === 4, 'groupBy recorded: true → 5, false → 4');
  ok(g.body.aggregate.totals.ips === 9 && g.body.aggregate.totals.groups === 2, 'totals over the whole population: 9 IPs, 2 groups (an agent never adds rows)');
  ok(g.body._aggregate.inputSource === 'content[0].text', 'inputSource stamped: content[0].text');
  ok('fromCache' in (run(internetdb, { from: 'results', groupBy: ['fromCache'] }).body.aggregate.rows[0]), 'groupBy fromCache is a legitimate fact (H13)');
}

// ── 2. Input selection ───────────────────────────────────────────────────────────────────────────────────────────────
section('2. Input selection (§4.3)');
{
  const r = run(abuseipdb, { from: 'result[*]', metrics: { reports: 'sum:totalReports' } });
  ok(r.outcome === 'ok' && r.body._aggregate.inputSource === 'structuredContent', 'twins: structuredContent wins');
  ok(r.body.aggregate.totals.reports === 53, 'sum over ONE twin = 53 (reading both twins would give 106)');
  ok(r.body.aggregate.totals.inputItems === 3, 'inputItems 3 (both twins would give 6)');
  const wrongRoot = run(abuseipdb, { from: '[*]' });
  ok(wrongRoot.outcome === 'error' && wrongRoot.code === 'AGGREGATE_PATH_NOT_ARRAY', "root depends on the twin: '[*]' fails on structuredContent { result }");
  ok(/Top-level keys: result\(array 3\)/.test(wrongRoot.text), 'path error lists top-level key names + types (Q-3)');
  ok(!/192\.0\.2/.test(wrongRoot.text), 'path error carries no response value');

  const svcErr = A.aggregateCallResult({ isError: true, content: [{ type: 'text', text: '{"results":[],"error":"rate limited"}' }] }, spec({ from: 'results' }));
  ok(svcErr.outcome === 'service-error', 'isError: service error passed through, never aggregated (no true-looking 0)');
  ok(/^The service returned an error; nothing was aggregated\./.test(svcErr.text), 'service error carries the fixed prefix');
  const scFalse = A.aggregateCallResult({ structuredContent: { success: false, error: 'bad key', results: [] }, content: [] }, spec({ from: 'results' }));
  ok(scFalse.outcome === 'service-error' && /bad key/.test(scFalse.text), 'structuredContent.success === false → service error');
  const long = A.aggregateCallResult({ isError: true, content: [{ type: 'text', text: 'x'.repeat(5000) }] }, spec({ from: 'results' }));
  ok(long.text.length < 2200 && /more characters not shown/.test(long.text), 'service error capped at 2,000 characters');

  const amb = A.aggregateCallResult({ content: [{ type: 'text', text: '[]' }, { type: 'text', text: '[]' }] }, spec({ from: '[*]' }));
  ok(amb.code === 'AGGREGATE_AMBIGUOUS_INPUT' && /2 content items/.test(amb.text), 'two text items, no structuredContent → AMBIGUOUS_INPUT with the count');
  const nj = A.aggregateCallResult({ content: [{ type: 'text', text: 'not json' }] }, spec({ from: '[*]' }));
  ok(nj.code === 'AGGREGATE_NOT_JSON' && /callCompleted: true/.test(nj.text), 'non-JSON text → NOT_JSON, callCompleted true');
  const prim = A.aggregateCallResult({ content: [{ type: 'text', text: '42' }] }, spec({ from: '[*]' }));
  ok(prim.code === 'AGGREGATE_NOT_JSON', 'JSON scalar → NOT_JSON');
  const rootArr = A.aggregateCallResult({ content: [{ type: 'text', text: JSON.stringify(abuseList) }] }, spec({ from: '[*]', metrics: { n: 'count' } }));
  ok(rootArr.outcome === 'ok' && rootArr.body.aggregate.totals.n === 3, "root array with from '[*]'");
}

// ── 3. Spec validation ───────────────────────────────────────────────────────────────────────────────────────────────
section('3. Spec validation (§5.1, §5.3)');
{
  const bad = (s: unknown, re: RegExp, label: string) => {
    const v = A.validateAggregateSpec(s);
    ok(!v.ok && v.code === 'AGGREGATE_SPEC_INVALID' && v.message.startsWith('AGGREGATE_SPEC_INVALID:') && re.test(v.message), label);
  };
  ok(A.validateAggregateSpec({ from: 'results[*]' }).ok, 'minimal spec valid');
  const c = A.validateAggregateSpec({ from: 'results[*]' }).spec;
  ok(c.limit === 25 && c.metrics.count === 'count' && Array.isArray(c.groupBy), 'defaults: limit 25, metrics {count}, groupBy []');
  bad({ from: 'results', extra: 1 }, /Unrecognized key/, 'strict top level');
  bad({ from: 'results', where: [{ field: 'a', op: 'eq', value: 1, x: 2 }] }, /Unrecognized key/, 'strict where clause');
  bad({ from: 'results', sort: { by: 'count', dir: 'asc', x: 1 } }, /Unrecognized key/, 'strict sort');
  bad({ from: 'results', limit: 51 }, /limit must be at most 50/, 'limit max 50');
  bad({ from: 'results', limit: 0 }, /limit must be at least 1/, 'limit min 1');
  ok(A.validateAggregateSpec({ from: 'results', limit: 50 }).ok, 'limit 50 accepted');
  bad({ from: 'a.b.c.d.e.f.g.h.i' }, /more than 8 segments/, 'from ≤ 8 segments');
  ok(A.validateAggregateSpec({ from: 'a.b.c.d.e.f.g.h' }).ok, 'from 8 segments accepted');
  bad({ from: 'a'.repeat(64) + '.' + 'b'.repeat(64) + '.' + 'c'.repeat(64) + '.' + 'd'.repeat(64) + '.e' }, /longer than 256/, 'from ≤ 256 characters');
  bad({ from: 'a[*].b[*].c[*]' }, /\[\*\] more than 2 times/, '[*] at most twice');
  ok(A.validateAggregateSpec({ from: 'a[*].b[*]' }).ok, '[*] twice accepted');
  bad({ from: '__proto__.x' }, /not allowed/, '__proto__ segment refused');
  bad({ from: 'a', groupBy: ['constructor'] }, /not allowed/, 'constructor field refused');
  bad({ from: 'a', groupBy: ['a[0]'] }, /no brackets/, 'brackets in a field path refused');
  bad({ from: 'a', groupBy: ['a', 'b', 'c', 'd'] }, /more than 3 fields/, 'groupBy ≤ 3');
  bad({ from: 'a', where: Array.from({ length: 11 }, () => ({ field: 'x', op: 'exists' })) }, /more than 10 clauses/, 'where ≤ 10');
  bad({ from: 'a', where: [{ field: 'x', op: 'eq', value: 'v'.repeat(201) }] }, /longer than 200/, 'where string ≤ 200');
  bad({ from: 'a', where: [{ field: 'x', op: 'in', value: Array.from({ length: 51 }, (_, i) => i) }] }, /longer than 50/, 'in list ≤ 50');
  bad({ from: 'a', where: [{ field: 'x', op: 'exists', value: 1 }] }, /must be absent/, 'exists takes no value');
  bad({ from: 'a', where: [{ field: 'x', op: 'in', value: 1 }] }, /needs a list/, 'in needs a list');
  bad({ from: 'a', where: [{ field: 'x', op: 'contains', value: 1 }] }, /needs a string/, 'contains needs a string');
  bad({ from: 'a', where: [{ field: 'x', op: 'gte', value: true }] }, /number or a string/, 'gte needs number|string');
  bad({ from: 'a', where: [{ field: 'x', op: 'eq', value: { a: 1 } }] }, /AGGREGATE_SPEC_INVALID/, 'object value refused');
  bad({ from: 'a', where: [{ field: 'x', op: 'regex', value: '.*' }] }, /AGGREGATE_SPEC_INVALID/, 'no regex op');
  bad({ from: 'a', metrics: {} }, /1–12 metrics/, 'metrics ≥ 1');
  bad({ from: 'a', metrics: Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`m${i}`, 'count'])) }, /1–12 metrics/, 'metrics ≤ 12');
  bad({ from: 'a', metrics: { '1bad': 'count' } }, /name must match/, 'metric name grammar');
  bad({ from: 'a', metrics: { n: 'median:x' } }, /not one of/, 'unknown metric op');
  bad({ from: 'a', metrics: { n: 'count:x' } }, /takes no field/, 'count takes no field');
  bad({ from: 'a', metrics: { n: 'sum' } }, /needs a field/, 'sum needs a field');
  // [A-4] reserved names
  for (const r of ['rows', 'rest', 'totals', 'siblings', 'missing', 'groups', 'skipped', 'restItems', 'tiedAtCutoff', 'values', 'distinct', 'shown', 'truncated', 'length', 'head', '_x']) {
    const v = A.validateAggregateSpec({ from: 'a', metrics: { [r]: 'count' } });
    if (v.ok) { ok(false, `reserved metric name '${r}' refused`); }
  }
  ok(true, 'every reserved name refused as a metric name (rows, rest, totals, siblings, missing, groups, skipped, …, _x)');
  bad({ from: 'a', groupBy: [{ field: 'x', as: 'groups' }] }, /reserved output name/, "reserved 'as' name refused");
  bad({ from: 'a', groupBy: ['totals'] }, /reserved output name/, 'reserved row key from a field name refused');
  bad({ from: 'a', groupBy: ['asn'], metrics: { asn: 'count' } }, /equals a group row key/, 'metric name equal to a row key refused');
  bad({ from: 'a', groupBy: ['x.asn', 'y.asn'] }, /used twice/, 'duplicate row key refused');
  bad({ from: 'a', sort: { by: 'nope', dir: 'asc' } }, /neither a metric/, 'sort.by must exist');
  bad({ from: 'a', metrics: { v: 'values:ip' }, sort: { by: 'v', dir: 'asc' } }, /cannot be sorted/, 'values metric not sortable');
  // whole spec ≤ 4 KB, either form [SO-F-10]
  const big = { from: 'a', where: Array.from({ length: 10 }, (_, i) => ({ field: `f${i}`, op: 'in', value: Array.from({ length: 50 }, (_, j) => `v${j}xxxxx`) })) };
  bad(big, /at most 4096/, 'object-form spec > 4 KB refused');
  bad(JSON.stringify({ from: 'a', pad: 'x'.repeat(5000) }), /string form is \d+ characters/, 'string-form spec > 4 KB refused before parse');
  bad('{not json', /not JSON/, 'string form not JSON');
  // idempotent string preprocess (TA-F9)
  const s1 = A.validateAggregateSpec(JSON.stringify({ from: 'results[*]', metrics: { unique_ips: 'countDistinct:ip' } }));
  const s2 = A.validateAggregateSpec(s1.spec);
  ok(s1.ok && s2.ok && JSON.stringify(s1.spec) === JSON.stringify(s2.spec), 'string → object → object: idempotent, identical canonical spec');
  ok(s1.spec.metrics.unique_ips === 'countDistinct:ip', 'metric name kept as sent (unique_ips stays unique_ips)');
  const pp1 = A.parseIfJsonString({ from: 'a' }); const pp2 = A.parseIfJsonString(pp1);
  ok(JSON.stringify(pp1) === JSON.stringify(pp2), 'preprocess(preprocess(x)) === preprocess(x)');
  const poisoned = JSON.parse('{"from":"a","__proto__":{"polluted":1}}');
  const vp = A.validateAggregateSpec(poisoned);
  ok(vp.ok && ({} as any).polluted === undefined, 'a parsed __proto__ key is stripped; no prototype pollution');
  const caller = { from: 'a' }; A.validateAggregateSpec(caller);
  ok(JSON.stringify(caller) === '{"from":"a"}', "the caller's object is never mutated");
  // schema used at L1: JSON Schema renders the object form
  const { zodToJsonSchema } = require('zod-to-json-schema');
  const js = zodToJsonSchema(A.AggregateSpecSchema, { target: 'jsonSchema7' });
  ok(js && js.type === 'object' && js.properties && js.properties.from, 'AggregateSpecSchema advertises the object form in JSON Schema');
  const l1 = A.AggregateSpecSchema.safeParse({ from: 'a', bogus: 1 });
  ok(!l1.success && l1.error.issues.every((i: any) => String(i.message).startsWith('AGGREGATE_SPEC_INVALID:')), 'every L1 issue message starts AGGREGATE_SPEC_INVALID:');
  ok(A.AggregateSpecSchema.safeParse(JSON.stringify({ from: 'a' })).success, 'L1 accepts the string form');
}

// ── 4. Operators and value semantics ─────────────────────────────────────────────────────────────────────────────────
section('4. where ops and value semantics (§5.2)');
{
  const items = text({ results: [
    { id: 1, port: 443, tag: 'a', name: 'alpha', n: 5 },
    { id: 2, port: '443', tag: null, name: 'beta', n: 'x' },
    { id: 3, tag: 'b', name: 'gamma-alpha', n: 7 },
    { id: 4, port: 80, tag: 'a', name: 'delta' },
  ] });
  const count = (where: unknown[]) => run(items, { from: 'results', where }).body.aggregate.totals.matchedItems;
  ok(count([{ field: 'port', op: 'eq', value: 443 }]) === 1, 'eq strict: 443 ≠ "443"');
  ok(count([{ field: 'port', op: 'ne', value: 443 }]) === 3, 'ne: absent counts as not-equal');
  ok(count([{ field: 'port', op: 'in', value: [443, 80] }]) === 2, 'in');
  ok(count([{ field: 'port', op: 'notIn', value: [443, 80] }]) === 2, 'notIn');
  ok(count([{ field: 'tag', op: 'exists' }]) === 3, 'exists = present and non-null');
  ok(count([{ field: 'tag', op: 'missing' }]) === 1 && count([{ field: 'port', op: 'missing' }]) === 1, 'missing = absent or null');
  ok(count([{ field: 'port', op: 'gte', value: 100 }]) === 1, 'gte numeric (string "443" not compared to a number)');
  ok(count([{ field: 'port', op: 'lte', value: 443 }]) === 2, 'lte numeric');
  ok(count([{ field: 'name', op: 'gte', value: 'c' }]) === 2, 'gte on strings');
  ok(count([{ field: 'name', op: 'contains', value: 'alpha' }]) === 2, 'contains = String.includes');
  ok(count([{ field: 'name', op: 'contains', value: '.*' }]) === 0, 'contains never a RegExp');
  ok(count([{ field: 'tag', op: 'eq', value: 'a' }, { field: 'port', op: 'eq', value: 80 }]) === 1, 'clauses ANDed');
  const mixed = run(items, { from: 'results', groupBy: ['port'] }).body.aggregate;
  ok(mixed.totals.mixedTypeKeys.includes('port'), 'mixedTypeKeys reports a field holding number and string');
  ok(mixed.totals.groups === 4, 'no coercion: 443, "443", absent and 80 are four groups');
  const miss = run(items, { from: 'results', groupBy: ['tag'] }).body.aggregate.rows;
  const absent = miss.filter((r: any) => r.tag === null && r.missing === true);
  const pnull = miss.filter((r: any) => r.tag === null && r.missing === false);
  ok(absent.length === 0 && pnull.length === 1, 'present-null → tag null, missing false');
  const miss2 = run(items, { from: 'results', groupBy: ['port'] }).body.aggregate.rows;
  ok(miss2.some((r: any) => r.port === null && r.missing === true), 'absent → port null, missing true (no "(none)" sentinel)');
  const sum = run(items, { from: 'results', metrics: { total: 'sum:n', lo: 'min:n', hi: 'max:n' } }).body.aggregate.totals;
  ok(sum.total === 12 && sum.lo === 5 && sum.hi === 7, 'sum/min/max over finite numbers');
  ok(sum.skipped.total.nonNumeric === 1 && sum.skipped.total.missing === 1, 'skipped: nonNumeric 1 ("x"), missing 1');
  const ns = A.aggregateCallResult(text({ r: [{ k: { a: 1 } }] }), spec({ from: 'r', groupBy: ['k'] }));
  ok(ns.code === 'AGGREGATE_FIELD_NOT_SCALAR', 'object group value → FIELD_NOT_SCALAR');
  const nsd = A.aggregateCallResult(text({ r: [{ k: [1] }] }), spec({ from: 'r', metrics: { d: 'countDistinct:k' } }));
  ok(nsd.code === 'AGGREGATE_FIELD_NOT_SCALAR', 'array distinct value → FIELD_NOT_SCALAR');
  const unsafe = A.aggregateCallResult({ content: [{ type: 'text', text: '{"r":[{"id":9007199254740993},{"id":9007199254740995}]}' }] }, spec({ from: 'r', metrics: { d: 'countDistinct:id' } }));
  ok(unsafe.code === 'AGGREGATE_UNSAFE_INTEGER' && /'id'/.test(unsafe.text), 'integer beyond 2^53 → UNSAFE_INTEGER naming the field');
  const floats = run(text({ r: [{ s: 1.5 }, { s: 2.5 }] }), { from: 'r', groupBy: ['s'] });
  ok(floats.outcome === 'ok' && floats.body.aggregate.totals.groups === 2, 'non-integer floats group normally');
  const v6 = run(text({ r: [{ ip: '2001:db8::1' }, { ip: '2001:0DB8:0:0:0:0:0:1' }] }), { from: 'r', metrics: { d: 'countDistinct:ip' } });
  ok(v6.body.aggregate.totals.d === 2, 'IPv6 forms compare byte for byte (two keys, no normalisation)');
  const self = run(text({ r: ['a', 'b', 'a'] }), { from: 'r', groupBy: ['$'], sort: { by: 'count', dir: 'desc' } });
  ok(self.body.aggregate.rows[0].value === 'a' && self.body.aggregate.rows[0].count === 2, "'$' groups by the item itself (row key 'value')");
  const nested = run(cloudflare, { from: 'data.zones[*].events[*]', groupBy: ['rule'], metrics: { ips: 'countDistinct:ip', events: 'count' }, sort: { by: 'events', dir: 'desc' } });
  ok(nested.outcome === 'ok' && nested.body.aggregate.totals.inputItems === 6, 'cloudflare nested [*].[*] flattens to 6 events');
  ok(nested.body.aggregate.totals.ips === 4, 'totals.ips over the population = 4 distinct IPs');
  ok(nested.body.aggregate.rows[0].rule === 'r1' && nested.body.aggregate.rows[0].events === 3, 'sorted desc, r1 first with 3');
  const idx = run(cloudflare, { from: 'data.zones[1].events', metrics: { n: 'count' } });
  ok(idx.body.aggregate.totals.n === 3, '[n] index selects one array');
  const past = A.aggregateCallResult(cloudflare, spec({ from: 'data.zones[5].events' }));
  ok(past.code === 'AGGREGATE_PATH_NOT_ARRAY' && /past an array of 2/.test(past.text), '[n] past the end → PATH_NOT_ARRAY');
  const notArr = A.aggregateCallResult(cloudflare, spec({ from: 'data.total' }));
  ok(notArr.code === 'AGGREGATE_PATH_NOT_ARRAY', 'path to a scalar → PATH_NOT_ARRAY');
  const fl = run(text({ m: [[1, 2], [3]] }), { from: 'm[*][*]', metrics: { s: 'sum:$' } });
  ok(fl.body.aggregate.totals.inputItems === 3 && fl.body.aggregate.totals.s === 6, 'each [*] flattens exactly one level');
  const own = A.aggregateCallResult(text({ r: [{ a: 1 }] }), spec({ from: 'r', groupBy: ['toString'] }));
  ok(own.outcome === 'ok' && own.body.aggregate.rows[0].missing === true, 'inherited properties are not read (own properties only)');
}

// ── 5. Output: rows, totals, rest, values, siblings, sort ───────────────────────────────────────────────────────────
section('5. Output (§6.2, §6.3)');
{
  // 10 groups by asn; asn i has (i+1) items; ips are shared across groups so countDistinct over the union ≠ the sum.
  const recs: any[] = [];
  for (let g = 0; g < 10; g++) for (let k = 0; k <= g; k++) recs.push({ asn: `AS${100 + g}`, ip: `192.0.2.${k}`, score: g });
  const p = text({ results: recs, total: recs.length, hasMore: false, nested: { x: 1 } });
  const r = run(p, { from: 'results', groupBy: ['asn'], metrics: { ips: 'countDistinct:ip', n: 'count', s: 'sum:score', lo: 'min:score', hi: 'max:score', f: 'first:ip', l: 'last:ip', v: 'values:ip' }, sort: { by: 'n', dir: 'desc' }, limit: 3 });
  const a = r.body.aggregate;
  ok(a.rows.length === 3 && a.rows[0].asn === 'AS109' && a.rows[0].n === 10, 'rows: top 3 by count desc');
  ok(a.rest.restGroups === 7 && a.rest.restItems === 28, 'rest: restGroups 7, restItems 28 (1+…+7)');
  ok(a.rest.ips === 7, 'rest.countDistinct recomputed over the UNION = 7 (summing rows would give 28)');
  ok(a.rest.n === 28 && a.rest.s === [0, 1, 2, 3, 4, 5, 6].reduce((x, g) => x + g * (g + 1), 0), 'rest.count and rest.sum recomputed');
  ok(a.rest.lo === 0 && a.rest.hi === 6, 'rest.min / rest.max recomputed');
  ok(!('f' in a.rest) && !('l' in a.rest) && !('v' in a.rest), 'rest omits first/last/values');
  ok(a.totals.ips === 10 && a.totals.n === 55 && a.totals.groups === 10, 'totals over the whole post-where population');
  ok(a.rows[0].v.distinct === 10 && a.rows[0].v.shown === 10 && a.rows[0].v.values[0] === '192.0.2.0', 'values: first-seen, distinct + shown');
  ok(a.rows[0].f === '192.0.2.0' && a.rows[0].l === '192.0.2.9', 'first / last in input order');
  ok(a.siblings.total === 55 && a.siblings.hasMore === false && !('nested' in a.siblings), 'siblings: scalar total/hasMore kept, objects dropped');
  ok(!('budget' in run(internetdb, { from: 'results' }).body.aggregate.siblings), "greynoise/internetdb 'budget' object is not carried (H14)");
  const cf = run(cloudflare, { from: 'data.zones[0].events', metrics: { n: 'count' } }).body.aggregate.siblings;
  ok(cf.success === true && cf['data.zones[0].zone'] === 'example.com', 'parent siblings named by their dotted path');
  const cf2 = run(cloudflare, { from: 'data.zones[*].events[*]' }).body.aggregate.siblings;
  ok(cf2['data.total'] === 6 && cf2['data.hasMore'] === false, "a source's own total / hasMore survive beside the computed count");
  const vals = run(text({ r: Array.from({ length: 30 }, (_, i) => ({ ip: `10.0.0.${i}` })) }), { from: 'r', metrics: { v: 'values:ip' } }).body.aggregate.totals.v;
  ok(vals.shown === 20 && vals.values.length === 20 && vals.distinct === 30, 'values capped at 20 shown, distinct is the true total');
  // tie-break and tiedAtCutoff (BC-F18)
  const ties = run(text({ r: [{ k: 'b' }, { k: 'a' }, { k: 'c' }, { k: 'd' }] }), { from: 'r', groupBy: ['k'], sort: { by: 'count', dir: 'desc' }, limit: 2 }).body.aggregate;
  ok(ties.rows.map((x: any) => x.k).join() === 'a,b', 'ties broken by group key ascending');
  ok(ties.totals.tiedAtCutoff === 2, 'tiedAtCutoff counts groups past the cut equal to the last kept row');
  const multi = run(text({ r: [{ a: 1, b: 'x' }, { a: 1 }] }), { from: 'r', groupBy: ['a', { field: 'b', as: 'bee' }] }).body.aggregate.rows;
  ok(multi.some((x: any) => Array.isArray(x.missing) && x.missing.join() === 'bee'), 'several groupBy fields: missing lists the absent row keys');
  const none = run(text({ r: [] }), { from: 'r', metrics: { s: 'sum:x', lo: 'min:x' } }).body.aggregate;
  ok(none.rows.length === 0 && none.totals.groups === 0 && none.totals.s === null && none.totals.lo === null, 'empty population: no rows, sum/min null (not a true-looking 0)');
  ok(none.rest.restGroups === 0, 'rest present with restGroups 0');
  const body = r.body;
  ok(body._aggregate.specVersion === 1 && body._aggregate.spec.limit === 3 && body._aggregate.copiedStringsFrom === 'test-service' && body._aggregate.valuesOrder === 'first-seen', '_aggregate provenance: specVersion, spec, copiedStringsFrom, valuesOrder');
  ok(typeof body._aggregate.computeOps === 'number' && typeof body._aggregate.computeMs === 'number' && body._aggregate.outputChars === JSON.stringify(body.aggregate).length, '_aggregate computeOps / computeMs / outputChars');
  ok(!('inputSha256' in body._aggregate) && !('truncatedInput' in body._aggregate) && !('inputItems' in body._aggregate), 'no inputSha256 / truncatedInput / _aggregate.inputItems (Q-5, removed fields)');
  ok(!JSON.stringify(body).includes('"score"'), 'no raw item in a success body (field names appear only as spec)');
  const longStr = run(text({ r: [{ k: 'x'.repeat(600) }, { k: 'x'.repeat(600) }, { k: 'x'.repeat(599) + 'y' }] }), { from: 'r', groupBy: ['k'] }).body.aggregate;
  ok(longStr.totals.groups === 2 && longStr.rows.every((x: any) => x.k.truncated === true && x.k.length >= 600 && x.k.head.length === 200), 'copied string > 512 → { truncated, length, head }; grouping uses the full value');
}

// ── 6. R10 redact-on-copy (§8.1, SO-F-2) ─────────────────────────────────────────────────────────────────────────────
section('6. R10 on copied values, one case per key family');
{
  const PH = '<<REDACTED-SECRET>>';
  const pw = run(text({ r: [{ user: 'a', password: 'Hunter2-Sup3r-S3cret!' }] }), { from: 'r', groupBy: [{ field: 'password', as: 'k' }] }).body;
  ok(pw.aggregate.rows[0].k === PH && pw._aggregate.redactedValues === 1, "password field grouped under a caller name 'k' comes back redacted (planted password)");
  ok(!JSON.stringify(pw).includes('Hunter2'), 'the planted password appears nowhere in the body');
  const tok = run(text({ r: [{ api_token: 'ghp_' + 'A'.repeat(36) }] }), { from: 'r', metrics: { v: 'values:api_token' } }).body.aggregate.totals.v.values[0];
  ok(tok === PH || (typeof tok === 'string' && !tok.includes('AAAAAAAAAAAA')), 'token family redacted in values:');
  const comm = run(text({ r: [{ community: 'n0tpublic-ro' }] }), { from: 'r', metrics: { f: 'first:community' } }).body.aggregate.totals.f;
  ok(comm === PH, 'community family redacted in first:');
  const env = run(text({ env: [{ name: 'DB_PASSWORD', value: 'pa55w0rd-LongValue-9' }] }), { from: 'env', metrics: { v: 'values:value' } }).body.aggregate.totals.v.values[0];
  ok(env === PH, 'env pair family: `value` redacted with its sibling `name`');
  const nested = run(text({ r: [{ name: 'app', env0: { name: 'DB_PASSWORD', value: 'pa55w0rd-LongValue-9' } }] }), { from: 'r', metrics: { v: 'values:env0.value' } }).body.aggregate.totals.v.values[0];
  ok(nested === PH, 'env pair NESTED under a field path: judged with the name beside it, not the top-level item (sec-ops S4 Finding A)');
  const nestedGroup = run(text({ r: [{ name: 'app', env0: { name: 'DB_PASSWORD', value: 'pa55w0rd-LongValue-9' } }] }), { from: 'r', groupBy: [{ field: 'env0.value', as: 'k' }] }).body.aggregate.rows[0].k;
  ok(nestedGroup === PH, 'the same nested env pair as a group key is redacted');
  const args = run(text({ c: [{ args: '--password=s3cr3t-Value-77' }] }), { from: 'c', groupBy: ['args'] }).body.aggregate.rows[0].args;
  ok(typeof args === 'string' && !args.includes('s3cr3t-Value-77'), 'args flag family redacted');
  const sib = run(text({ secret_key: ['aB3dE5', 'gH7jK9', 'mN1pQ3', 'sT5vX7z'].join(''), r: [] }), { from: 'r' }).body.aggregate.siblings.secret_key;
  ok(sib === PH, 'a sibling credential is redacted too');
  const counts = run(text({ r: [{ password: 'Aa1!xxxxxxxx1' }, { password: 'Bb2!yyyyyyyy2' }] }), { from: 'r', metrics: { d: 'countDistinct:password' } }).body;
  ok(counts.aggregate.totals.d === 2 && counts._aggregate.redactedValues === 0, 'counting runs on raw values: countDistinct:password = 2, nothing copied');
  const ipKeep = run(internetdb, { from: 'results', metrics: { v: 'values:ip' } }).body.aggregate.totals.v.values;
  ok(ipKeep.length === 9 && ipKeep[0] === '192.0.2.10', 'IPs are not redacted (no false positive on the use case)');
}

// ── 7. Limits, budget and adversarial timing (§7) ────────────────────────────────────────────────────────────────────
section('7. Limits, operation budget, adversarial timing');
{
  const time = (f: () => unknown) => { const t = process.hrtime.bigint(); const r = f(); return { r, ms: Number(process.hrtime.bigint() - t) / 1e6 }; };
  const oneMB = { content: [{ type: 'text', text: JSON.stringify({ r: [{ s: 'x'.repeat(999_900) }] }) }] };
  ok(oneMB.content[0].text.length <= 1_000_000, 'fixture: a ~1 MB text');
  const t1 = time(() => run(oneMB, { from: 'r', metrics: { n: 'count' } }));
  ok((t1.r as any).outcome === 'ok', `1 MB text parsed and aggregated (${t1.ms.toFixed(1)} ms)`);
  ok(t1.ms < 1500, `1 MB parse + evaluate under 1,500 ms on this host (${t1.ms.toFixed(1)} ms) — the prod-sized-host figure is owed before S6`);
  const manyNodes = JSON.stringify({ r: Array.from({ length: 19_000 }, (_, i) => ({ ip: `10.${i % 256}.${(i >> 8) % 256}.1`, k: i % 97, t: 'abc' })) });
  ok(manyNodes.length > 700_000 && manyNodes.length <= 1_000_000, `fixture: ${manyNodes.length} chars, ~76,000 values`);
  const t1b = time(() => run({ content: [{ type: 'text', text: manyNodes }] }, { from: 'r', groupBy: ['k'], metrics: { ips: 'countDistinct:ip' } }));
  ok((t1b.r as any).outcome === 'ok' && t1b.ms < 1500, `~1 MB of many small records: parse + walk + evaluate ${t1b.ms.toFixed(1)} ms on this host`);
  const over = A.aggregateCallResult({ content: [{ type: 'text', text: ' '.repeat(1_000_001) }] }, spec({ from: 'r' }));
  ok(over.code === 'AGGREGATE_INPUT_TOO_LARGE', 'text > 1 MB refused BEFORE parse');
  let deep: any = 0; for (let i = 0; i < 100; i++) deep = [deep];
  const td = time(() => A.aggregateCallResult({ structuredContent: { r: deep } }, spec({ from: 'r' })));
  ok((td.r as any).code === 'AGGREGATE_INPUT_TOO_LARGE' && td.ms < 100, `deep nesting (100) refused by the iterative walk (${td.ms.toFixed(1)} ms)`);
  const wide = { structuredContent: { r: Array.from({ length: 200_001 }, () => 0) } };
  ok(A.aggregateCallResult(wide, spec({ from: 'r' })).code === 'AGGREGATE_INPUT_TOO_LARGE', 'more than 200,000 nodes refused');
  const tooMany = { structuredContent: { r: Array.from({ length: 20_001 }, () => 1) } };
  ok(A.aggregateCallResult(tooMany, spec({ from: 'r' })).code === 'AGGREGATE_INPUT_TOO_LARGE', 'more than 20,000 items refused');
  const maxItems = { structuredContent: { r: Array.from({ length: 20_000 }, (_, i) => ({ s: `item-${i}-${'q'.repeat(20)}`, k: i % 50 })) } };
  const where10 = Array.from({ length: 10 }, (_, i) => ({ field: 's', op: 'contains', value: `item-${i}` }));
  const t2 = time(() => run(maxItems, { from: 'r', where: where10, groupBy: ['k'], metrics: { d: 'countDistinct:s', n: 'count' } }));
  ok((t2.r as any).outcome === 'ok', `20,000 tiny items × 10 contains clauses evaluated (${t2.ms.toFixed(1)} ms)`);
  ok(t2.ms < 1500, `under 1,500 ms on this host (${t2.ms.toFixed(1)} ms)`);
  const t3 = time(() => run(maxItems, { from: 'r', groupBy: ['s'], metrics: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i}`, 'countDistinct:s'])) }));
  ok((t3.r as any).outcome === 'ok', `20,000 groups × 12 distinct metrics within the budget (${t3.ms.toFixed(1)} ms, ${(t3.r as any).body?._aggregate.computeOps} ops)`);
  const bud = A.aggregateCallResult(maxItems, spec({ from: 'r', groupBy: ['k'] }), { opsBudget: 1000 });
  ok(bud.code === 'AGGREGATE_BUDGET_EXCEEDED', 'operation budget → BUDGET_EXCEEDED (reproducible)');
  const bud2 = A.aggregateCallResult(maxItems, spec({ from: 'r', groupBy: ['k'] }), { opsBudget: 1000 });
  ok(bud2.text === bud.text, 'the budget refusal is reproducible (identical text on a re-run)');
  const tmo = A.aggregateCallResult(maxItems, spec({ from: 'r', groupBy: ['k'] }), { deadlineMs: -1 });
  ok(tmo.code === 'AGGREGATE_TIMEOUT' && /not reproducible/.test(tmo.text), 'deadline backstop → TIMEOUT, marked not reproducible');
  const gk = A.aggregateCallResult(text({ r: [{ a: 'x'.repeat(700), b: 'y'.repeat(400) }] }), spec({ from: 'r', groupBy: ['a', 'b'] }));
  ok(gk.code === 'AGGREGATE_GROUP_KEY_TOO_LONG', 'composite group key > 1 KB refused, never hashed');
}

// ── 8. Error contract text (§9, S0 T-2) ──────────────────────────────────────────────────────────────────────────────
section('8. Error text facts');
{
  const pre = A.aggregateErrorText('AGGREGATE_DISABLED', { callCompleted: false });
  ok(/^AGGREGATE_DISABLED: the service was not called\./.test(pre) && /\[errorType: AGGREGATE · aggregateError: AGGREGATE_DISABLED · callCompleted: false\]$/.test(pre), 'pre-call text: code, not called, fact trailer');
  const post = A.aggregateErrorText('AGGREGATE_NOT_JSON', { callCompleted: true, inputSource: 'content[0].text' });
  ok(/^AGGREGATE_NOT_JSON: the service call completed;.*\(input: content\[0\]\.text\)/.test(post) && /callCompleted: true\]$/.test(post), 'post-call text: code, completed, inputSource, fact trailer');
  ok(!/retry|health/i.test(pre + post), 'no retry or health advice');
  const ns = A.aggregateErrorText('AGGREGATE_NOT_SUPPORTED', { callCompleted: false, reason: 'not-opted-in' });
  ok(/Reason: not-opted-in\./.test(ns) && /reason: not-opted-in\]$/.test(ns), 'NOT_SUPPORTED carries its reason');
  ok(A.PRE_CALL_CODES.has('AGGREGATE_MISPLACED') && !A.PRE_CALL_CODES.has('AGGREGATE_NOT_JSON'), 'pre-call / post-call code sets');
}

// ── 9. Printed envelope and the row budget at the real nesting (§6.5 [A-2]) ─────────────────────────────────────────
section('9. Printed envelope measure + row budget');
{
  const { EmbeddedMCPServer } = require('../lib/mcp/embedded-server');
  const server = new EmbeddedMCPServer({ logLevel: 'error' });
  const makeEnvelope = (rows: number) => {
    const recs: any[] = [];
    for (let i = 0; i < rows; i++) for (let k = 0; k < 2; k++) recs.push({ asn: `AS${396000 + i}`, ip: `192.0.2.${(i * 2 + k) % 250}` });
    const r = run(text({ results: recs, total: recs.length }), { from: 'results[*]', groupBy: ['asn'], metrics: { ips: 'countDistinct:ip' }, sort: { by: 'ips', dir: 'desc' }, limit: Math.min(50, Math.max(1, rows)) });
    return {
      success: true, targetService: 'greynoise-service', tool: 'check_ips', arguments: { ips: ['192.0.2.1', '192.0.2.2'] }, result: r.body,
      _meta: { tool: 'services', timestamp: '2026-12-10T00:00:00.000Z', sdkNative: true },
      metadata: { executionTime: 123, maxExecutionTime: 30000, effectiveTimeout: 30000, requestedTimeout: null, timeoutClamped: false, targetServiceId: 'greynoise-service', sourceUser: 'user@example.com', endpoint: 'http://127.0.0.1:3105/mcp', timestamp: '2026-12-10T00:00:00.000Z' },
      nextSteps: ['✅ Service call completed'],
    };
  };
  const env = makeEnvelope(5);
  const enhanced = (server as any).enhanceWithStructuredOutput(env, 'services', { action: 'call' });
  const agentView = { content: enhanced.content || [], isError: enhanced.isError || false, _meta: { executionTime: 1765000000000, serverName: 'paichart-embedded-mcp', toolName: 'services' } };
  ok(JSON.stringify(agentView, null, 2).length === A.printedEnvelopeLength(env), 'handler measure === what the loop prints (real enhanceWithStructuredOutput + the mcpService shape)');
  const e0 = A.printedEnvelopeLength(makeEnvelope(1));
  const e50 = A.printedEnvelopeLength(makeEnvelope(50));
  const perRow = (e50 - e0) / 49;
  const fit = Math.floor((A.LIMITS.ENVELOPE_PRINTED_MAX - e0) / perRow) + 1;
  console.log(`     row budget (greynoise-like 1 groupBy + 1 metric, real nesting): ${e0} chars at 1 row, ${perRow.toFixed(1)} per row ⇒ ~${fit} rows under ${A.LIMITS.ENVELOPE_PRINTED_MAX}`);
  ok(perRow > 0 && fit >= 25, `the default limit (25) fits for the use-case row shape (~${fit} rows)`);
  ok(A.envelopeCapRefusal(makeEnvelope(5)) === null, 'a small envelope passes the cap');
  ok(e50 > A.LIMITS.ENVELOPE_PRINTED_MAX ? /AGGREGATE_OUTPUT_TOO_LARGE/.test(A.envelopeCapRefusal(makeEnvelope(50))) : true, 'a 50-row envelope over the cap is refused, never shrunk');
  const big = makeEnvelope(50);
  big.result.aggregate.rows.forEach((r: any) => { r.asn = 'Z'.repeat(150); });
  const ref = A.envelopeCapRefusal(big);
  ok(typeof ref === 'string' && /wrapper \d+, body \d+/.test(ref) && /About \d+ of 50 rows would fit/.test(ref), 'cap refusal states the size, the wrapper/body split and the rows that fit');
}

section('AGGREGATE-DATE-MINMAX (2026-12-10): min / max over ISO dates');
{
  const items = { r: [
    { k: 'a', t: '2026-12-09T23:43:04.773Z' },
    { k: 'a', t: '2026-12-09T22:27:43+00:00' },
    { k: 'b', t: '2026-12-10T03:01:26Z' },
    { k: 'b', t: '2026-12-08' },
    { k: 'c', t: '2026-12-09T10:00:00' },          // zoneless: never compared
    { k: 'c', t: 'yesterday' },                     // not a date
    { k: 'd', t: 5 },                               // a number after nothing: kind number
  ] };
  const r = run(text(items), { from: 'r', groupBy: ['k'], metrics: { first: 'min:t', last: 'max:t' }, sort: { by: 'last', dir: 'desc' } }).body.aggregate;
  const row = (k: string) => r.rows.find((x: any) => x.k === k);
  ok(row('a').first === '2026-12-09T22:27:43+00:00' && row('a').last === '2026-12-09T23:43:04.773Z', 'min / max compare instants across zone spellings and return the string the source sent');
  ok(row('b').first === '2026-12-08' && row('b').last === '2026-12-10T03:01:26Z', 'a date-only value counts (UTC midnight) beside a date-time');
  ok(row('c').first === null && row('c').last === null, 'a zoneless date-time and a non-date string are never compared');
  ok(r.rows[0].k === 'b', 'sorting by a date max orders by instant (newest first)');
  ok(r.totals.first === '2026-12-08' && r.totals.skipped.first && r.totals.skipped.first.nonNumeric === 2 && r.totals.skipped.first.mixedKind === 1, 'totals: oldest over all dates; 2 non-dates skipped; the number after dates counted as mixedKind');
  const mixed = run(text({ r: [{ t: 3 }, { t: '2026-01-01Z' }, { t: '2026-01-01T00:00:00Z' }, { t: 1 }] }), { from: 'r', metrics: { lo: 'min:t' } }).body.aggregate.totals;
  ok(mixed.lo === 1 && mixed.skipped.lo.mixedKind === 1, 'a metric keeps the kind of its first value; a date after numbers is mixedKind, never compared');
  const sumDates = run(text({ r: [{ t: '2026-12-09T23:43:04Z' }] }), { from: 'r', metrics: { s: 'sum:t' } }).body.aggregate.totals;
  ok(sumDates.s === null && sumDates.skipped.s.nonNumeric === 1 && !('mixedKind' in sumDates.skipped.s), 'sum never adds dates (nonNumeric, no mixedKind counter)');
  const limited = run(text({ r: [{ k: 'x', t: '2026-12-01Z' }, { k: 'y', t: '2026-12-05T00:00:00Z' }, { k: 'z', t: '2026-12-03T00:00:00Z' }] }), { from: 'r', groupBy: ['k'], metrics: { m: 'max:t' }, sort: { by: 'm', dir: 'desc' }, limit: 1 }).body.aggregate;
  ok(limited.rows[0].k === 'y' && limited.rest.m === '2026-12-03T00:00:00Z', 'rest recomputes a date max over the groups past the limit');
}

console.log(`\n${failed === 0 ? '✅' : '❌'} hub aggregate module: ${passed} passed, ${failed} failed\n`);
process.exit(failed === 0 ? 0 : 1);
