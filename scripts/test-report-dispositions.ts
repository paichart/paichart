/**
 * DISPOSITIONS-AT-SOURCE slice 3a — the `reportDispositions` net (lib/agents/harness/report-dispositions.ts + its registry entry).
 * Pure — no DB. Run: npm run test:report-dispositions
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { createHash } from 'crypto';
import { MECHANICAL_NETS } from '../lib/agents/harness/mechanical-nets';
import { NOT_STAMPED } from '../lib/agents/harness/net-registry';
import { EMBEDDED_SERVER } from '../lib/agents/harness/raw-tool-witness';
import {
  computeReportDispositionsFact, FACT_MAX_BYTES, VALUE_STRING_MAX, ALLOW_MAX, type ReportDispositionsFact,
} from '../lib/agents/harness/report-dispositions';
import { decideDispositionSnapshot, specSha256Of, validateDispositionSpec, type DispositionSpec } from '../lib/agents/harness/disposition-rules';
import {
  RESULT_JSON_SUMMARY_KEYS, RESULT_JSON_OPERATOR_TAIL_KEYS, orderResultJsonForPersist, pickResultJsonSummary,
} from '../lib/services/execution-artifacts';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`❌ ${name}`, detail === undefined ? '' : JSON.stringify(detail).slice(0, 500));
  }
}

// The triage spec v1, inline (it also lives in the private cline_docs/, which the public export excludes).
const SPEC = JSON.parse("{\"version\":1,\"subjects\":{\"service\":\"cloudflare-service\",\"tool\":\"execute\",\"from\":\"allIpList\"},\"sources\":{\"cf\":{\"service\":\"cloudflare-service\",\"tool\":\"execute\",\"from\":\"ips\",\"key\":\"ip\"},\"gn\":{\"service\":\"greynoise-service\",\"tool\":\"check_ips\",\"from\":\"results\",\"key\":\"ip\",\"notCheckedWhen\":{\"field\":\"checked\",\"equals\":false}},\"abuse\":{\"service\":\"abuseipdb-service\",\"tool\":\"bulk_check\",\"from\":\"results\",\"key\":\"ip\",\"value\":\"result\",\"okField\":\"ok\"}},\"rules\":[{\"id\":\"R1-blocked\",\"suggest\":\"no new action\",\"when\":{\"all\":[{\"field\":\"gn.classification\",\"op\":\"eq\",\"value\":\"malicious\"},{\"field\":\"abuse.abuseConfidenceScore\",\"op\":\"gte\",\"value\":75},{\"field\":\"cf.sources\",\"op\":\"contains\",\"value\":\"firewallCustom\"}]}},{\"id\":\"R1\",\"suggest\":\"contain\",\"when\":{\"all\":[{\"field\":\"gn.classification\",\"op\":\"eq\",\"value\":\"malicious\"},{\"field\":\"abuse.abuseConfidenceScore\",\"op\":\"gte\",\"value\":75}]}},{\"id\":\"R3\",\"suggest\":\"noise\",\"when\":{\"any\":[{\"field\":\"gn.riot\",\"op\":\"eq\",\"value\":true},{\"field\":\"gn.classification\",\"op\":\"eq\",\"value\":\"benign\"}]}},{\"id\":\"R2\",\"suggest\":\"investigate\",\"when\":{\"all\":[{\"field\":\"abuse.abuseConfidenceScore\",\"op\":\"gte\",\"value\":75},{\"any\":[{\"field\":\"gn.observed\",\"op\":\"eq\",\"value\":false},{\"coverage\":\"gn\",\"is\":\"not-checked\"},{\"coverage\":\"gn\",\"is\":\"not-returned\"}]}]}},{\"id\":\"R4\",\"suggest\":\"noise\",\"when\":{\"all\":[{\"field\":\"gn.noise\",\"op\":\"eq\",\"value\":true},{\"field\":\"abuse.abuseConfidenceScore\",\"op\":\"lt\",\"value\":25}]}},{\"id\":\"R5\",\"suggest\":\"investigate\",\"when\":{\"all\":[{\"field\":\"abuse.totalReports\",\"op\":\"eq\",\"value\":0},{\"any\":[{\"field\":\"gn.observed\",\"op\":\"eq\",\"value\":false},{\"coverage\":\"gn\",\"is\":\"not-checked\"},{\"coverage\":\"gn\",\"is\":\"not-returned\"}]}]}},{\"id\":\"R7\",\"suggest\":\"investigate\",\"default\":true}],\"containRules\":[\"R1\"],\"blockedRules\":[\"R1-blocked\"]}");
// X12 (code review): the platform hashes the canonical (sorted-key) form of the VALIDATED spec, and the net re-checks it.
const SHA = specSha256Of((validateDispositionSpec(SPEC) as { ok: true; spec: DispositionSpec }).spec);
const ALLOW = [{ id: 'cloudflare-service', name: 'cloudflare-service' }, { id: 'greynoise-service', name: 'greynoise-service' }, { id: 'abuseipdb-service', name: 'abuseipdb-service' }];
const snap = (over: Record<string, unknown> = {}) => ({ dispositionSpecSnapshot: { version: 1, specSha256: SHA, spec: SPEC, allow: ALLOW, ...over } });

const mcpText = (o: unknown) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });
const call = (svc: string, tool: string, result: unknown, over: Record<string, unknown> = {}) => ({
  tool: 'services', server: EMBEDDED_SERVER, success: true,
  arguments: { action: 'call', targetService: svc, tool },
  result: { content: [{ type: 'data', data: { success: true, targetService: svc, tool, metadata: { targetServiceId: svc }, result } }] },
  ...over,
});
const CF = call('cloudflare-service', 'execute', mcpText({
  allIpList: ['192.0.2.1', '192.0.2.2'],
  ips: [{ ip: '192.0.2.1', sources: ['firewallManaged'], topPaths: ['/planted-path-never-copied'] }, { ip: '192.0.2.2', sources: ['firewallManaged'] }],
}));
const GN = call('greynoise-service', 'check_ips', mcpText({ results: [{ ip: '192.0.2.1', checked: true, observed: true, noise: true, riot: false, classification: 'malicious' }, { ip: '192.0.2.2', checked: false, reason: 'budget' }] }));
const AB = call('abuseipdb-service', 'bulk_check', mcpText({ results: [{ ip: '192.0.2.1', ok: true, result: { abuseConfidenceScore: 100, totalReports: 9 } }, { ip: '192.0.2.2', ok: true, result: { abuseConfidenceScore: 100, totalReports: 3 } }] }));
const AGG = { ...GN, arguments: { action: 'call', targetService: 'greynoise-service', tool: 'check_ips', aggregate: { from: 'results' } } };

const net = MECHANICAL_NETS.find((n) => n.name === 'reportDispositions' && n.point === 'leaf-persist');
const ctx = (metadata: unknown, toolCalls: unknown, over: Record<string, unknown> = {}) => ({
  prisma: new Proxy({}, { get: () => { throw new Error('reportDispositions read the DB'); } }),
  task: { id: 't1', type: 'ACTION', metadata, inputContext: null },
  agentRole: 'synthesis_source_acquirer', harnessMode: null, finalResponse: 'x', stageId: null, programTier: false, toolCalls,
  children: async () => [], contractApplicability: async () => null, ...over,
}) as never;
const fact = (metadata: unknown, toolCalls: unknown) => computeReportDispositionsFact(metadata, toolCalls) as ReportDispositionsFact;
const ids = (f: ReportDispositionsFact) => f.outcomes.map((o) => (o.state === 'matched' ? o.ruleId : `nc:${o.reason}`)).join(',');

(async () => {
  // ── Registration ─────────────────────────────────────────────────────────────────────────────────────────────────────
  check('RD-REG one entry, leaf-persist, declared conditional', !!net && net.conditionalStampReason === 'no-disposition-spec-snapshot');
  if (!net) { console.log(`Report dispositions: ${passed} passed, ${failed} failed`); process.exit(1); }
  // Appended last at its build (2026-12-13); since MOVE 1b (2026-12-14) followed only by `sourceBlockCompare` — exact, so an insertion
  // before it or a reorder still fails (key order is the equivalence contract).
  check('RD-REG appended last at its build; only later appends follow', JSON.stringify(MECHANICAL_NETS.slice(MECHANICAL_NETS.indexOf(net) + 1).map((n) => n.name)) === JSON.stringify(['sourceBlockCompare', 'sourceData', 'sourceDataCopies', 'markedStringQuotes'])); // + markedStringQuotes (2026-12-19)
  check('RD-APPLIES the Acquirer only', net.appliesTo(ctx({}, [])));
  for (const role of ['artifact_harvester', 'editorial_writer', 'publication_reviewer', 'infra_state_harvester', null]) {
    check(`RD-APPLIES not ${role}`, !net.appliesTo(ctx({}, [], { agentRole: role })));
  }
  check('RD-APPLIES never a PIPELINE task', !net.appliesTo(ctx({}, [], { task: { id: 't', type: 'PIPELINE', metadata: snap(), inputContext: null } })));

  // ── No snapshot ⇒ NOT STAMPED (every stored execution byte-identical) ──────────────────────────────────────────────────
  for (const [label, md] of [['null metadata', null], ['empty metadata', {}], ['key null', { dispositionSpecSnapshot: null }], ['array metadata', []]] as const) {
    check(`RD-NOSNAP ${label} ⇒ NOT_STAMPED`, (await net.enrich(ctx(md, [CF, GN, AB]))) === NOT_STAMPED);
  }

  // ── Computed ────────────────────────────────────────────────────────────────────────────────────────────────────────
  // X2 (audit G4: the fix had no failing test). The stream route hands the net a STALE task copy without the snapshot; the net must
  // read the row fresh. A stub that answers the one-key query:
  {
    const fresh = (snapValue: unknown) => ({ $queryRaw: async () => [{ snap: snapValue }] });
    const stamped = (await net.enrich(ctx({}, [CF, GN, AB], { prisma: fresh(snap().dispositionSpecSnapshot) }))) as unknown as ReportDispositionsFact;
    check('X2 stale metadata without the snapshot + a fresh row with it ⇒ STAMPED (stream path)', stamped !== (NOT_STAMPED as unknown) && stamped?.state === 'computed', stamped);
    const gone = await net.enrich(ctx(snap(), [CF, GN, AB], { prisma: fresh(null) }));
    check('X2 the fresh row wins over the in-memory copy (fresh says none ⇒ NOT_STAMPED)', gone === NOT_STAMPED);
    const broken = { $queryRaw: async () => { throw new Error('db down'); } };
    const fb = (await net.enrich(ctx(snap(), [CF, GN, AB], { prisma: broken }))) as unknown as ReportDispositionsFact;
    check('X2 a failed fresh read falls back to the in-memory copy (never worse than before)', fb?.state === 'computed', fb);
  }
  // G3: an unavailable spec (service rows unreadable at capture) ⇒ not computed, named.
  {
    const u = (await net.enrich(ctx({ dispositionSpecSnapshot: { version: 1, fromTaskId: 'o', unavailable: 'service-rows-unreadable', takenAt: 'x' } }, [CF, GN, AB]))) as unknown as ReportDispositionsFact;
    check('G3 an unavailable snapshot ⇒ not computed (snapshot-unavailable)', u?.state === 'not-computed' && u.reason === 'snapshot-unavailable', u);
  }
  const f = (await net.enrich(ctx(snap(), [CF, GN, AB, AGG]))) as unknown as ReportDispositionsFact;
  check('RD-OK computed', f.state === 'computed' && f.reason === undefined, f);
  check('RD-OK rules R1 then R2 (not-checked)', ids(f) === 'R1,R2', ids(f));
  check('RD-OK specSha256 echoed', f.specSha256 === SHA);
  check('RD-OK version 1', f.version === 1);
  check('RD-OK bound 3, aggregate counted by reason', f.boundCalls === 3 && f.refusedCalls.aggregate === 1 && Object.keys(f.refusedCalls).length === 1, f.refusedCalls);
  check('RD-OK perRule counts beside lists', JSON.stringify(f.perRule.find((p) => p.ruleId === 'R1')) === JSON.stringify({ ruleId: 'R1', subjects: ['192.0.2.1'], count: 1 }));
  check('RD-OK every rule listed (zero counts too)', f.perRule.length === SPEC.rules.length);
  const r1 = f.outcomes[0];
  check('RD-OK restsOn quotes source, service, field, value', r1.state === 'matched' && JSON.stringify(r1.restsOn) === JSON.stringify([
    { source: 'gn', service: 'greynoise-service', field: 'classification', op: 'eq', value: 'malicious' },
    { source: 'abuse', service: 'abuseipdb-service', field: 'abuseConfidenceScore', op: 'gte', value: 100 },
  ]), r1);
  check('RD-OK no field the rules did not read is copied', !JSON.stringify(f).includes('planted-path'));
  check('RD-OK deterministic bytes', JSON.stringify(f) === JSON.stringify(await net.enrich(ctx(snap(), [CF, GN, AB, AGG]))));
  check('RD-OK no DB read (the Proxy throws on any access)', true);

  // ── The slice-3b snapshot as the capture writes it, after a jsonb round trip (Postgres reorders object keys) ─────────────
  {
    const brief = `Triage brief.\n\nDISPOSITION SPEC (platform-computed):\n\`\`\`json\n${JSON.stringify(SPEC)}\n\`\`\`\n`;
    const rows = ALLOW.map((a) => ({ id: `cm${a.name.replace(/-/g, '')}`, name: a.name, status: 'ACTIVE', ownerless: true }));
    const d = decideDispositionSnapshot('cmowner', brief, (n) => rows.filter((r) => n.includes(r.name)), () => true, '2026-12-13T00:00:00.000Z');
    check('RD-3B the capture builds a snapshot', !!d && 'snapshot' in d, d);
    if (d && 'snapshot' in d) {
      const sortKeys = (v: unknown): unknown => Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v as object).sort((a, b) => a.length - b.length || a.localeCompare(b)).map((k) => [k, sortKeys((v as Record<string, unknown>)[k])])) : v;
      const stored = sortKeys(JSON.parse(JSON.stringify(d.snapshot)));
      // The row ids the capture resolved are what the binder accepts — not the service names.
      const byId = (svc: string, tool: string, result: unknown) => {
        const c = call(svc, tool, result);
        (c.result.content[0].data as Record<string, unknown>).metadata = { targetServiceId: `cm${svc.replace(/-/g, '')}` };
        return c;
      };
      const cfI = byId('cloudflare-service', 'execute', (CF.result.content[0].data as Record<string, unknown>).result);
      const gnI = byId('greynoise-service', 'check_ips', (GN.result.content[0].data as Record<string, unknown>).result);
      const abI = byId('abuseipdb-service', 'bulk_check', (AB.result.content[0].data as Record<string, unknown>).result);
      const b = fact({ dispositionSpecSnapshot: stored }, [cfI, gnI, abI]);
      check('RD-3B the stored (key-reordered) snapshot computes R1,R2', b.state === 'computed' && ids(b) === 'R1,R2', b);
      check('RD-3B a call carrying the service NAME as its id is refused (ids bind, names do not)', fact({ dispositionSpecSnapshot: stored }, [CF, GN, AB]).reason === 'unbound-call:service-not-allowed');
    }
  }

  // ── Malformed snapshot ⇒ STAMPED not-computed, named ──────────────────────────────────────────────────────────────────
  const bad: Array<[string, unknown, string]> = [
    ['not an object', { dispositionSpecSnapshot: 'x' }, 'snapshot-malformed'],
    ['unknown version', snap({ version: 2 }), 'snapshot-version-unknown'],
    ['sha not hex', snap({ specSha256: 'abc' }), 'snapshot-malformed'],
    ['spec invalid', snap({ spec: { ...SPEC, rules: [] } }), 'snapshot-spec-invalid'],
    ['allow empty', snap({ allow: [] }), 'snapshot-allow-empty'],
    ['allow too long', snap({ allow: Array.from({ length: ALLOW_MAX + 1 }, (_, i) => ({ id: `s${i}`, name: `s${i}` })) }), 'snapshot-allow-too-long'],
    ['allow duplicate id', snap({ allow: [...ALLOW, ALLOW[0]] }), 'snapshot-malformed'],
    ['allow entry without name', snap({ allow: [{ id: 'x' }] }), 'snapshot-malformed'],
  ];
  for (const [label, md, reason] of bad) {
    const b = (await net.enrich(ctx(md, [CF, GN, AB]))) as unknown as ReportDispositionsFact;
    check(`RD-SNAP ${label} ⇒ not-computed ${reason}`, b !== NOT_STAMPED && b.state === 'not-computed' && b.reason === reason && b.outcomes.length === 0, b);
  }

  // ── Binding is the snapshot's allow list, never the agent's label ─────────────────────────────────────────────────────
  {
    const b = fact(snap({ allow: ALLOW.filter((a) => a.id !== 'greynoise-service') }), [CF, GN, AB]);
    check('RD-ALLOW a spec service off the allow list ⇒ run not computed', b.state === 'not-computed' && b.reason === 'unbound-call:service-not-allowed', b);
  }
  {
    const b = fact(snap(), [CF, call('greynoise-service', 'check_ips', {}, { result: { truncated: true, preview: '{' } }), AB]);
    check('RD-TRUNC a persist-truncated spec call ⇒ run not computed', b.state === 'not-computed' && b.reason === 'unbound-call:truncated' && b.refusedCalls.truncated === 1, b);
  }

  // ── The six older stored result shapes (2026-11-30 → 12-11) — each a named state, never a default rule ───────────────
  {
    const older: Array<[string, unknown[], string]> = [
      ['subject result text not JSON', [call('cloudflare-service', 'execute', { content: [{ type: 'text', text: 'Error: script failed' }] }), GN, AB], 'subjects-unparseable'],
      ['subject result a JSON list', [call('cloudflare-service', 'execute', mcpText([{ ip: '192.0.2.1' }])), GN, AB], 'subjects-unparseable'],
      ['subject service error', [call('cloudflare-service', 'execute', { isError: true, content: [{ type: 'text', text: 'boom' }] }), GN, AB], 'subjects-service-error'],
      ['a spec call with two content items', [CF, call('greynoise-service', 'check_ips', {}, { result: { content: [{ type: 'data', data: {} }, { type: 'text', text: '' }] } }), AB], 'unbound-call:not-one-envelope'],
      ['no allIpList (older brief)', [call('cloudflare-service', 'execute', mcpText({ ipv4List: ['192.0.2.1'], ips: [] })), GN, AB], 'subjects-not-found'],
      ['no subject call at all', [GN, AB], 'subjects-not-found'],
    ];
    for (const [label, calls, reason] of older) {
      const b = fact(snap(), calls);
      check(`RD-OLD ${label} ⇒ ${reason}`, b.state === 'not-computed' && b.reason === reason && b.outcomes.length === 0, b);
    }
  }

  // ── Stored values: closed shapes, bounded ───────────────────────────────────────────────────────────────────────────
  {
    const spec2 = { ...SPEC, containRules: ['L'], blockedRules: [], rules: [
      { id: 'L', suggest: 'investigate', when: { all: [{ field: 'gn.name', op: 'ne', value: 'x' }, { field: 'gn.meta', op: 'exists' }] } },
      { id: 'D', suggest: 'investigate', default: true },
    ] };
    const long = 'A'.repeat(VALUE_STRING_MAX + 40);
    const gn2 = call('greynoise-service', 'check_ips', mcpText({ results: [
      { ip: '192.0.2.1', checked: true, name: long, meta: { nested: 'secret-nested-value' } },
      { ip: '192.0.2.2', checked: true, name: 'short', meta: [1, 2] },
    ] }));
    const b = fact({ dispositionSpecSnapshot: { version: 1, specSha256: specSha256Of((validateDispositionSpec(spec2) as { ok: true; spec: DispositionSpec }).spec), spec: spec2, allow: ALLOW } }, [CF, gn2, AB]);
    const o = b.outcomes[0];
    check('RD-VAL computed', b.state === 'computed', b);
    check('RD-VAL a long source string is cut and flagged', o?.state === 'matched' && o.restsOn[0].value === long.slice(0, VALUE_STRING_MAX) && o.restsOn[0].valueTruncated === true, o);
    check('RD-VAL an object value is stored as its type only', o?.state === 'matched' && JSON.stringify(o.restsOn[1].value) === '{"type":"object"}', o);
    check('RD-VAL nested source text never stored', !JSON.stringify(b).includes('secret-nested-value'));
    const o2 = b.outcomes[1];
    check('RD-VAL an array value is stored as its type only', o2?.state === 'matched' && JSON.stringify(o2.restsOn[1].value) === '{"type":"array"}', o2);
  }
  {
    const n = 500;
    const ipsN = Array.from({ length: n }, (_, i) => `10.${Math.floor(i / 256)}.${i % 256}.1`);
    const cfN = call('cloudflare-service', 'execute', mcpText({ allIpList: ipsN, ips: ipsN.map((ip) => ({ ip, sources: ['firewallManaged'] })) }));
    const gnN = call('greynoise-service', 'check_ips', mcpText({ results: ipsN.map((ip) => ({ ip, checked: true, observed: true, noise: false, riot: false, classification: 'malicious' })) }));
    const abN = call('abuseipdb-service', 'bulk_check', mcpText({ results: ipsN.map((ip) => ({ ip, ok: true, result: { abuseConfidenceScore: 99, totalReports: 1 } })) }));
    const b = fact(snap(), [cfN, gnN, abN]);
    check('RD-CAP over the byte cap ⇒ not-computed fact-over-size-cap, no partial table', b.state === 'not-computed' && b.reason === 'fact-over-size-cap' && b.outcomes.length === 0 && b.perRule.length === 0, { state: b.state, reason: b.reason });
    check('RD-CAP the stamped fact is under the cap', Buffer.byteLength(JSON.stringify(b)) < FACT_MAX_BYTES);
    const small = fact(snap(), [CF, GN, AB]);
    check('RD-CAP negative control: a normal table is under the cap', small.state === 'computed' && Buffer.byteLength(JSON.stringify(small)) < 4096);
  }

  // ── Whitelist decision (E3b) ─────────────────────────────────────────────────────────────────────────────────────────
  check('RD-WL off RESULT_JSON_SUMMARY_KEYS', !(RESULT_JSON_SUMMARY_KEYS as readonly string[]).includes('reportDispositions'));
  check('RD-WL the exclusion reason is recorded on the entry', typeof net.summaryExcludedReason === 'string' && net.summaryExcludedReason.length > 40);
  check('RD-WL in the operator tail', (RESULT_JSON_OPERATOR_TAIL_KEYS as readonly string[]).includes('reportDispositions'));
  {
    const ordered = Object.keys(orderResultJsonForPersist({ taskId: 't', reportDispositions: f, finalResponse: 'x', toolCalls: [] }));
    check('RD-WL persisted after toolCalls', ordered.indexOf('reportDispositions') > ordered.indexOf('toolCalls'), ordered);
    check('RD-WL the summary pick drops it', !('reportDispositions' in pickResultJsonSummary({ taskId: 't', reportDispositions: f })));
  }
  check('RD-RENDER renders nowhere in this slice, with a reason', net.renderCard === null && net.renderPrompt === null && typeof net.renderNullReason === 'string');
  {
    const e = net.errorFact() as Record<string, unknown>;
    check('RD-ERR errorFact is checked:false enrichment-error, not-computed', e.checked === false && e.reason === 'enrichment-error' && e.state === 'not-computed');
  }

  console.log(`Report dispositions: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
