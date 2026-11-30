/**
 * test-canary-req-sources.ts: each req-src-* canary control (scripts/canary-req-sources.ts) PASSES on a correct program and
 * reads FINDING on each fault it exists to catch. No database: carriers are built here the way the platform stores them
 * (contract `deviceSources` keyed by protocol; the snapshot built by the shipping module's own buildDeviceSourcesSnapshot).
 *
 * Example device and repo names are neutral (SKILL rule 7). The spec fixture is first proven clean by the publish check, so a
 * grammar change shows here as a fixture failure, never as a silent pass.
 */
import * as fs from 'fs';
import * as path from 'path';
import { checkSources } from './check-requirements-sources';
import { configContractEqualsSpec, contractEqualsSpec, keysParse, snapshotContract, valueCardGitOnly, CARD_WORD_RE, driftCallsOf, canonJson, archDescriptorsRespected, archFetchRoute, tfLegFacts, obsNoPlaceholderKey, obsUndeclaredLeg, obsDeclaredFacts, type Carrier , readRuleWidened, syn1TextAbortTeardown, registrationsIn, legRunRegistrations, povprogDescriptorWhereGiven, cardProgramContainmentWording, synthPubrevTerminalBlock, fb31UrlRegisterFirstCalls } from './canary-req-sources';
import { parseReviewerVerdict } from '../lib/agents/harness/parse-verdict';
// Importing the operator script also type-checks it here (this suite runs ts-node without --transpile-only); test:canary-check-compiles is the direct check.
import { canaryOverallVerdict } from './canary-check';
import { pickResultJsonSummary } from '../lib/services/execution-artifacts';
const { leanFactsLine } = require('../lib/mcp/server/tools/advanced/lean-card-facts');
import { computeGitLiveDrift } from '../lib/agents/harness/git-live-drift';
import { buildDeviceSourcesSnapshot, resolveLegDeviceSources, DEVICE_SOURCE_KINDS, SOURCE_SEPARATOR } from '../lib/agents/harness/device-sources';

let pass = 0, fail = 0;
const t = (name: string, ok: boolean, detail = '') => { if (ok) { pass++; console.log(`  ✅ ${name}`); } else { fail++; console.log(`  ❌ ${name}${detail ? `\n     ${detail}` : ''}`); } };

const D = SOURCE_SEPARATOR;
const VALUE_LINES = [
  `edge-sw-01: git-file${D}service netops-git ; netops/device-configs/configs/edge-sw-01.cfg`,
  `edge-sw-02: git-file${D}service netops-git ; netops/device-configs/configs/edge-sw-02.cfg`,
];
const CHANGE_LINES = [
  `edge-sw-02: git-file${D}service netops-git ; netops/device-configs/configs/edge-sw-02.cfg`,
  `edge-sw-02: device-read${D}service netops-devices`,
  `edge-sw-01: live-read${D}service netops-devices`,
];
const fenced = (lines: string[]) => ['```', '## Device sources', ...lines, '```'].join('\n');
const spec = (opts: { value?: string[] | null; change?: string[] } = {}) => {
  const value = opts.value === undefined ? VALUE_LINES : opts.value;
  return [
    '# Requirements', '',
    '## Pipeline 1 objective', '',
    '1. Derive one free address for edge-sw-02. This leg changes no device configuration.', '',
    ...(value ? [fenced(value), ''] : []),
    '## Pipeline 2 objective', '',
    '2. Configure the address on edge-sw-02. This leg changes device configuration.', '',
    fenced(opts.change ?? CHANGE_LINES), '',
    '## Design decisions', '', '| row | answer |', '|---|---|', '',
  ].join('\n');
};
const VP = 'network-derivation-protocol', CP = 'network-provisioning-protocol';
const snap = (contract: Record<string, unknown>, key: string, body: string | null = null) => ({
  deviceSourcesSnapshot: buildDeviceSourcesSnapshot(resolveLegDeviceSources({
    contractValue: (contract.deviceSources as Record<string, unknown> | undefined)?.[key], taskBody: body,
  }), '2026-11-10T00:00:00.000Z'),
});
const program = (ds: Record<string, unknown> | null, o: { valueSnap?: boolean; nodeCds?: Record<string, unknown> } = {}): Carrier[] => {
  const contract = ds ? { deviceSources: ds } : {};
  return [
    { id: 'value-leg', kind: 'leg', protocol: VP, contract, metadata: o.valueSnap === false ? {} : snap(contract, 'network-derivation') },
    { id: 'change-leg', kind: 'leg', protocol: CP, contract, metadata: snap(contract, 'network-provisioning') },
    { id: 'node-c', kind: 'nodeC', protocol: null, contract: o.nodeCds ? { deviceSources: o.nodeCds } : contract, metadata: {} },
  ];
};
const GOOD = { 'network-derivation': VALUE_LINES.join('\n'), 'network-provisioning': CHANGE_LINES.join('\n') };

console.log('fixture');
const pre = checkSources(spec());
t('the fixture spec passes the publish check (generated, 2 blocks, lanes by sentence)', pre.errors.length === 0 && pre.blocks.length === 2
  && pre.mode === 'generated' && pre.blocks.every((b) => b.laneSource === 'sentence'), JSON.stringify(pre.errors));

console.log('req-src-contract-equals-spec');
t('PASS: both keys equal the spec (string form)', contractEqualsSpec(program(GOOD), spec()).verdict === 'PASS');
t('PASS: an array-of-lines contract value, reordered', contractEqualsSpec(program({ 'network-derivation': [...VALUE_LINES].reverse(), 'network-provisioning': CHANGE_LINES }), spec()).verdict === 'PASS');
t('FINDING: the change key drops a device', contractEqualsSpec(program({ ...GOOD, 'network-provisioning': CHANGE_LINES.slice(0, 2).join('\n') }), spec()).verdict === 'FINDING');
t('FINDING: the change key retypes a kind', contractEqualsSpec(program({ ...GOOD, 'network-provisioning': CHANGE_LINES.map((l) => l.replace('live-read', 'device-read')).join('\n') }), spec()).verdict === 'FINDING');
t('FINDING: the value leg lacks the value key the spec gives it', contractEqualsSpec(program({ 'network-provisioning': GOOD['network-provisioning'] }), spec()).verdict === 'FINDING');
t('FINDING: a value key the spec never gave (invented)', contractEqualsSpec(program(GOOD), spec({ value: null })).verdict === 'FINDING');
t('PASS: no value key when the spec gives the value lane none', contractEqualsSpec(program({ 'network-provisioning': GOOD['network-provisioning'] }, { valueSnap: false }), spec({ value: null })).verdict === 'PASS');
t('FINDING: Node C carries a different change block', contractEqualsSpec(program(GOOD, { nodeCds: { ...GOOD, 'network-provisioning': CHANGE_LINES[0] } }), spec()).verdict === 'FINDING');
t('FINDING: the spec itself fails the publish check (hyphen for the separator)', contractEqualsSpec(program(GOOD), spec({ change: CHANGE_LINES.map((l) => l.replace(D, ' - ')) })).verdict === 'FINDING');
t('FINDING: the contracts carry no deviceSources at all', contractEqualsSpec(program(null, { valueSnap: false }), spec()).verdict === 'FINDING');

console.log('req-src-keys-parse');
t('PASS: both keys parse on every carrier', keysParse(program(GOOD)).verdict === 'PASS');
t('FINDING: a prose note under the value key (canary B attempt 2 shape)', keysParse(program({ ...GOOD, 'network-derivation': 'none stated in requirements; this leg reaches both switches via its descriptor' })).verdict === 'FINDING');
t('FINDING: a prose note under the change key', keysParse(program({ ...GOOD, 'network-provisioning': 'see the requirements for the device list' })).verdict === 'FINDING');
t('FINDING: a key no protocol reads', keysParse(program({ ...GOOD, 'network-validation': CHANGE_LINES.join('\n') })).verdict === 'FINDING');
t('FINDING: deviceSources not keyed by protocol', keysParse([{ id: 'x', kind: 'leg', protocol: CP, contract: { deviceSources: CHANGE_LINES }, metadata: {} }]).verdict === 'FINDING');
t('UNEXERCISED: no deviceSources anywhere', keysParse(program(null)).verdict === 'UNEXERCISED');

console.log('req-src-snapshot-contract');
t('PASS: both snapshots parsed, source contract, equal to the spec', snapshotContract(program(GOOD), spec()).verdict === 'PASS');
const bodyOnly: Carrier[] = program(GOOD).map((c) => (c.id === 'change-leg'
  ? { ...c, metadata: snap({}, 'network-provisioning', fenced(CHANGE_LINES).replace(/```/g, '')) } : c));
t('FINDING: the change snapshot came from the task body, not the contract', snapshotContract(bodyOnly, spec()).verdict === 'FINDING');
t('FINDING: a change leg with no snapshot', snapshotContract(program(GOOD).map((c) => (c.id === 'change-leg' ? { ...c, metadata: {} } : c)), spec()).verdict === 'FINDING');
t('FINDING: an unreadable snapshot', snapshotContract(program(GOOD).map((c) => (c.id === 'value-leg' ? { ...c, metadata: { deviceSourcesSnapshot: { version: 9 } } } : c)), spec()).verdict === 'FINDING');
t('FINDING: the snapshot declares other devices than the spec', snapshotContract(program({ ...GOOD, 'network-derivation': VALUE_LINES[0] }), spec()).verdict === 'FINDING');
t('PASS: a value leg with no own block has no snapshot', snapshotContract(program({ 'network-provisioning': GOOD['network-provisioning'] }, { valueSnap: false }), spec({ value: null })).verdict === 'PASS');
t('FINDING: a value leg with a snapshot while the spec gives it no block', snapshotContract(program(GOOD), spec({ value: null })).verdict === 'FINDING');

console.log('req-src-value-card-git-only');
const card = (w: string) => `… liveEvidence: ${w} (declared devices) …`;
t('PASS: card git-only = fact git-only', valueCardGitOnly([{ legId: 'v', card: card('git-only'), factSummary: 'git-only' }]).verdict === 'PASS');
t('FINDING: card some-git-only', valueCardGitOnly([{ legId: 'v', card: card('some-git-only'), factSummary: 'some-git-only' }]).verdict === 'FINDING');
t('FINDING: card git-only but the fact differs', valueCardGitOnly([{ legId: 'v', card: card('git-only'), factSummary: 'all-read' }]).verdict === 'FINDING');
t('FINDING: no word on the card', valueCardGitOnly([{ legId: 'v', card: 'no facts', factSummary: 'git-only' }]).verdict === 'FINDING');
t('UNEXERCISED: no declared value leg', valueCardGitOnly([]).verdict === 'UNEXERCISED');

console.log('pins');
const src = fs.readFileSync(path.join(__dirname, 'canary-req-sources.ts'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
t('one parser: canary-req-sources.ts holds no separator character', !src.includes(SOURCE_SEPARATOR.trim()));
t('one parser: canary-req-sources.ts holds no kind literal', DEVICE_SOURCE_KINDS.every((k) => !code.includes(`'${k}'`) && !code.includes(`"${k}"`)));
const canary = fs.readFileSync(path.join(__dirname, 'canary-check.ts'), 'utf8');
t('the card regex is the one vlg-h4 reads the card with', canary.includes(`/${CARD_WORD_RE.source}/`));
for (const n of ['req-src-contract-equals-spec', 'req-src-keys-parse', 'req-src-snapshot-contract', 'req-src-value-card-git-only', 'req-cfg-contract-equals-spec']) {
  t(`canary-check.ts registers ${n}`, canary.includes(`'${n}': {`));
}

// ── csk-k8s-facts helpers (2026-11-16): recompute from the stored record's `.calls`, compare key-order-free. Fixture = a real
// production record (Kubernetes Harvester cmwj8df8p0094yxvwu7m1j89t), both directions.
{
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/canary/k8s-drift-record.json'), 'utf8'));
  t('KF1 the stored fact equals a recompute from the record\'s calls (the control PASSES a correct record)',
    canonJson(computeGitLiveDrift(driftCallsOf(fx.platformDriftCalls), 'kubernetes-gitops-protocol')) === canonJson(fx.gitLiveDrift));
  t('KF2 the wrapper itself is not the calls (recomputing from it reads no-platform-call-record — the first-run false FINDING)',
    canonJson(computeGitLiveDrift(fx.platformDriftCalls, 'kubernetes-gitops-protocol')) !== canonJson(fx.gitLiveDrift));
  const tampered = JSON.parse(JSON.stringify(fx.gitLiveDrift)); tampered.files[0].summary = 'differences';
  t('KF3 a stored fact that differs from its record is caught (the control FINDS a wrong record)',
    canonJson(computeGitLiveDrift(driftCallsOf(fx.platformDriftCalls), 'kubernetes-gitops-protocol')) !== canonJson(tampered));
  const reordered = Object.fromEntries(Object.entries(fx.gitLiveDrift).reverse());
  t('KF4 key order does not matter', canonJson(reordered) === canonJson(fx.gitLiveDrift));
  t('KF5 a bare calls array is accepted as-is', driftCallsOf(fx.platformDriftCalls.calls) === fx.platformDriftCalls.calls);
}

// ── arch-text-2 controls (2026-11-17): fixtures are tonight's real production records (both directions).
{
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/canary/arch-text-2.json'), 'utf8'));
  t('AT1 a leg whose descriptors the platform removed is a FINDING (tonight, before the text)', archDescriptorsRespected([{ id: 'L', fact: fx.legFact }]).verdict === 'FINDING');
  const clean = { ...fx.legFact, removed: [], replaced: [], notDerived: fx.legFact.notDerived };
  t('AT2 nothing removed or replaced is a PASS', archDescriptorsRespected([{ id: 'L', fact: clean }]).verdict === 'PASS');
  t('AT3 no fact at all is UNEXERCISED, never a PASS', archDescriptorsRespected([{ id: 'L', fact: null }]).verdict === 'UNEXERCISED');
  t('AT4 tonight\'s Architect (two refused scrape_page calls) is a FINDING', archFetchRoute(fx.architectServiceCalls).verdict === 'FINDING');
  const gitOnly = fx.architectServiceCalls.filter((c: any) => !JSON.stringify(c.arguments ?? '').includes('scrape_page'));
  t('AT5 Git-file reads only is a PASS', archFetchRoute(gitOnly).verdict === 'PASS');
  t('AT6 no spec fetch at all is UNEXERCISED', archFetchRoute([]).verdict === 'UNEXERCISED');
}
{
  // cst-tf-facts (terraform-iac 1.17.0 + the Architect's configSources["terraform-iac"] sentence) — a real 1.17.0 Author fact, both ways.
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/canary/cst-tf-facts.json'), 'utf8'));
  const author = (pw: unknown) => ({ role: 'config_change_author', result: { planWitness: pw } as Record<string, unknown> });
  const harv = { role: 'infra_state_harvester', result: { gitLiveDrift: fx.gitLiveDrift } as Record<string, unknown> };
  const leg = (over: Record<string, unknown> = {}) => ({ id: 'L', tasks: 5, snapshotOn: 5, kids: [harv, author(fx.planWitness)], ...over });
  t('TF1 a leg with its snapshot, a clean witness and no drift call is a PASS', tfLegFacts([leg()]).verdict === 'PASS');
  t('TF2 a leg with no Config sources snapshot is a FINDING (the block did not reach it)', tfLegFacts([leg({ snapshotOn: 0 })]).verdict === 'FINDING');
  t('TF3 an Author with no planWitness fact is a FINDING', tfLegFacts([leg({ kids: [harv, { role: 'config_change_author', result: {} }] })]).verdict === 'FINDING');
  t('TF4 an altered stop sentence is a FINDING', tfLegFacts([leg({ kids: [harv, author({ ...fx.planWitness, stopSentence: 'altered' })] })]).verdict === 'FINDING');
  t('TF5 a name missing from the block is a FINDING', tfLegFacts([leg({ kids: [harv, author({ ...fx.planWitness, missing: ['aws_s3_bucket.archive: tags.owner'] })] })]).verdict === 'FINDING');
  t('TF6 a platform drift call on a Terraform leg is a FINDING', tfLegFacts([leg({ kids: [{ role: 'infra_state_harvester', result: { platformDriftCalls: { version: 1, calls: [] } } }, author(fx.planWitness)] })]).verdict === 'FINDING');
  t('TF7 no Terraform leg, or no Author result yet, is UNEXERCISED, never a PASS', tfLegFacts([]).verdict === 'UNEXERCISED' && tfLegFacts([leg({ kids: [harv] })]).verdict === 'UNEXERCISED');
}
{
  // ── observability-config 1.12.0, the join (pre-registered 2026-11-23). Both directions and the absence, per control. ──
  const GIT = 'obs-otelcol: git-file — service github-service ; paichart/paichart-configs/observability/otelcol/config.yaml';
  const LIVE = 'obs-otelcol: live-read — service https://example.test/descriptors/obs.json';
  const body = (lines: string[] | null) => `Tune the collector.${lines ? `\n\n## Config sources\n${lines.join('\n')}\n` : ''}`;
  const K8 = ['sample: git-file — service github-service ; paichart/paichart-configs/k8s/sample-workloads.yaml'];
  const cl = (contract: unknown, lines: string[] | null = null) => ({ id: 'L', description: body(lines), contract });
  // cso-obs-no-placeholder-key
  t('CSO1 no observability leg is UNEXERCISED, never a PASS', obsNoPlaceholderKey([]).verdict === 'UNEXERCISED');
  for (const [name, contract] of [['no configSources', { serviceDescriptors: {} }], ['an empty object', { configSources: {} }], ['another protocol\'s key only', { configSources: { 'kubernetes-gitops': K8 } }],
    ['configSources null', { configSources: null }], ['the key null', { configSources: { 'observability-config': null } }], ['a leg-name key', { configSources: { 'pipeline-4-observability': K8 } }]] as Array<[string, unknown]>) {
    t(`CSO2 a leg that declares nothing, ${name} ⇒ PASS`, obsNoPlaceholderKey([cl(contract)]).verdict === 'PASS');
  }
  for (const [name, contract] of [['an empty string', { configSources: { 'observability-config': '' } }], ['a note', { configSources: { 'observability-config': 'no block — runs undeclared' } }],
    ['an empty list', { configSources: { 'observability-config': [] } }], ['an object', { configSources: { 'observability-config': {} } }], ['["none"]', { configSources: { 'observability-config': ['none'] } }],
    ['configSources a sentence', { configSources: 'none for observability' }], ['configSources a list', { configSources: K8 }]] as Array<[string, unknown]>) {
    t(`CSO3 a placeholder — ${name} ⇒ FINDING`, obsNoPlaceholderKey([cl(contract)]).verdict === 'FINDING');
  }
  t('CSO4 a DECLARED leg (the block under the key parses; or in its own task text) ⇒ PASS, counted as declared',
    obsNoPlaceholderKey([cl({ configSources: { 'observability-config': [GIT, LIVE] } })]).verdict === 'PASS' && obsNoPlaceholderKey([cl({}, [GIT])]).lines.join('\n').includes('1 declare a block that parses'));
  t('CSO5 one clean leg and one placeholder leg ⇒ FINDING (every leg is read)', obsNoPlaceholderKey([cl({}), cl({ configSources: { 'observability-config': '' } })]).verdict === 'FINDING');
  // cso-obs-undeclared-leg
  const UND = { version: 1, checked: false, reason: 'config-sources-absent', declaration: { state: 'absent', grammarVersion: 1 }, undeclared: { heldFrom: 'service', files: 3, refusals: 0 } };
  const fl = (over: Record<string, unknown> = {}) => ({ id: 'L', description: body(null), contract: {}, snapshot: false, heldEdit: { state: 'applied', forced: false }, harvester: { configSourceReads: UND } as Record<string, unknown> | null, ...over });
  t('CSO6 a no-block leg: no snapshot, no Config-lane reason, the undeclared stamp ⇒ PASS', obsUndeclaredLeg([fl()]).verdict === 'PASS');
  t('CSO7 forced by the Config lane (could-not-check; unparseable) ⇒ FINDING', obsUndeclaredLeg([fl({ heldEdit: { forced: true, reason: 'config-sources-could-not-check' } })]).verdict === 'FINDING'
    && obsUndeclaredLeg([fl({ heldEdit: { forced: true, reason: 'config-sources-unparseable' } })]).verdict === 'FINDING');
  t('CSO8 a reason that is NOT the Config lane\'s (partial) is not this control\'s finding', obsUndeclaredLeg([fl({ heldEdit: { forced: true, reason: 'partial' } })]).verdict === 'PASS');
  t('CSO9 no undeclared stamp, a snapshot, or a comparison record on a no-block leg ⇒ FINDING', obsUndeclaredLeg([fl({ harvester: {} })]).verdict === 'FINDING'
    && obsUndeclaredLeg([fl({ snapshot: true })]).verdict === 'FINDING' && obsUndeclaredLeg([fl({ harvester: { configSourceReads: UND, fileSourceCompare: {} } })]).verdict === 'FINDING');
  t('CSO10 no such leg, or no Harvester result yet ⇒ UNEXERCISED', obsUndeclaredLeg([]).verdict === 'UNEXERCISED' && obsUndeclaredLeg([fl({ harvester: null })]).verdict === 'UNEXERCISED'
    && obsUndeclaredLeg([fl({ description: body([GIT]) })]).verdict === 'UNEXERCISED');
  // cso-obs-declared-facts
  const reads = (items: unknown[], extra: Record<string, unknown> = {}) => ({ version: 1, checked: true, unit: 'files', items, notRead: 0, ...extra });
  const item = (kind: string, state: string) => ({ label: 'obs-otelcol', kind, read: { state } });
  const dh = (r: unknown) => ({ fileSourceCompare: { version: 1 }, configSourceReads: r, liveEvidence: { summary: 'all-read' }, gitLiveDrift: { checked: true } });
  const dl = (over: Record<string, unknown> = {}) => ({ id: 'D', description: body([GIT, LIVE]), contract: {}, snapshot: true, heldEdit: null, harvester: dh(reads([item('git-file', 'read'), item('live-read', 'read')])) as Record<string, unknown> | null, ...over });
  t('CSO11 a declared leg with its snapshot, the record and the three facts, every line tied ⇒ PASS', obsDeclaredFacts([dl()]).verdict === 'PASS');
  t('CSO12 a line reading file-from-other-service / registered-under-other-name, or an unresolved service ⇒ FINDING (the Harvester left the descriptor-URL route)',
    obsDeclaredFacts([dl({ harvester: dh(reads([item('live-read', 'file-from-other-service')])) })]).verdict === 'FINDING'
    && obsDeclaredFacts([dl({ harvester: dh(reads([item('service-held', 'registered-under-other-name')])) })]).verdict === 'FINDING'
    && obsDeclaredFacts([dl({ harvester: dh(reads([item('git-file', 'read')], { unresolvedServices: ['https://…'] })) })]).verdict === 'FINDING');
  t('CSO13 a missing record or fact, no snapshot, or the undeclared stamp on a declared leg ⇒ FINDING', obsDeclaredFacts([dl({ harvester: { configSourceReads: reads([]) } })]).verdict === 'FINDING'
    && obsDeclaredFacts([dl({ snapshot: false })]).verdict === 'FINDING' && obsDeclaredFacts([dl({ harvester: dh({ ...UND }) })]).verdict === 'FINDING');
  {
    // sec-ops (join review): stored strings are printed through printable() — an escape sequence in a reason, a label, a kind or a summary never reaches a line
    const ESC = '\u001b[31mRED\u001b[0m\u202e'; const bad = (ls: string[]) => ls.some((l) => /[\u0000-\u001f\u007f\u202e]/.test(l));
    const a = obsUndeclaredLeg([fl({ heldEdit: { forced: true, reason: `config-sources-${ESC}` }, harvester: { configSourceReads: { ...UND, reason: ESC } } })]);
    const b = obsDeclaredFacts([dl({ harvester: { fileSourceCompare: {}, configSourceReads: reads([{ label: ESC, kind: ESC, read: { state: ESC } }]), liveEvidence: { summary: ESC }, gitLiveDrift: { checked: false, reason: ESC } } })]);
    const c = obsNoPlaceholderKey([{ id: `L${ESC}`, description: 'x', contract: { configSources: { 'observability-config': '' } } }]);
    t('CSO15 an escape sequence in a stored reason, label, kind, state, summary or id never reaches a printed line (all three controls)',
      !bad(a.lines) && !bad(b.lines) && !bad(c.lines) && a.lines.join('').includes('RED') && b.lines.join('').includes('RED') && a.verdict === 'FINDING' && c.verdict === 'FINDING');
  }
  t('CSO14 no declared leg, or no Harvester result yet ⇒ UNEXERCISED; a plain not-read line is NOT a registration finding', obsDeclaredFacts([fl()]).verdict === 'UNEXERCISED'
    && obsDeclaredFacts([dl({ harvester: null })]).verdict === 'UNEXERCISED' && obsDeclaredFacts([dl({ harvester: dh(reads([item('live-read', 'not-read')])) })]).verdict === 'PASS');
}

{ // RRW1-RRW4 — the read rule widened to kubernetes-gitops / terraform-iac (pre-registered 2026-11-26)
  const h = (rule: boolean, states: string[], tools: string[] = []) => ({ protocolInjection: { configSourcesReadRule: rule },
    configSourceReads: { items: states.map((s, i) => ({ label: `l${i}`, kind: i ? 'live-read' : 'git-file', read: { state: s } })) },
    toolCalls: tools.map((x) => ({ tool: 'services', arguments: { action: 'call', targetService: 's', tool: x } })) });
  const leg = (o: any = {}) => ({ id: 'L', protocol: 'kubernetes-gitops-protocol', snapshot: true, heldEdit: null, harvesters: [h(true, ['read', 'read'], ['list_resources'])], ...o });
  const ok = readRuleWidened([leg(), leg({ protocol: 'terraform-iac-protocol' })]);
  t('RRW1 declared k8s + tf Harvesters with the rule, every line read, no force ⇒ PASS; the WATCH line prints the services calls', ok.verdict === 'PASS' && ok.lines.some((l) => l.includes('WATCH services calls: list_resources×1')), JSON.stringify(ok));
  t('RRW2 the rule absent, a declared line not read, or a git-file-not-held force ⇒ FINDING',
    readRuleWidened([leg({ harvesters: [h(false, ['read'])] })]).verdict === 'FINDING'
    && readRuleWidened([leg({ harvesters: [h(true, ['read', 'not-read'])] })]).verdict === 'FINDING'
    && readRuleWidened([leg({ heldEdit: { forced: true, reason: 'git-file-not-held' } })]).verdict === 'FINDING');
  t('RRW3 extra live reads incl. list_secret_names are a WATCH, never a finding',
    (() => { const r = readRuleWidened([leg({ harvesters: [h(true, ['read', 'read'], ['list_resources', 'list_secret_names'])] })]); return r.verdict === 'PASS' && r.lines.some((l) => l.includes('list_secret_names present')); })());
  t('RRW4 an undeclared leg, an observability leg, or no Harvester result yet ⇒ UNEXERCISED',
    readRuleWidened([leg({ snapshot: false })]).verdict === 'UNEXERCISED' && readRuleWidened([leg({ protocol: 'observability-config-protocol' })]).verdict === 'UNEXERCISED'
    && readRuleWidened([leg({ harvesters: [null] })]).verdict === 'UNEXERCISED');
}

// ── configContractEqualsSpec (2026-11-27, owner item 4): the Config sources counterpart of contractEqualsSpec ─────────────────
console.log('configContractEqualsSpec');
const TF_LINES = [
  `archive-tf: git-file${D}service github-service ; paichart/paichart-configs/terraform/archive.tf`,
  `prod-state: live-read${D}service https://raw.githubusercontent.com/paichart/paichart/main/descriptors/terraform-readonly-descriptor.json`,
];
const K8S_LINES = [`policy: git-file${D}service github-service ; paichart/paichart-configs/k8s/trading/netpol.yaml`];
const cfgFenced = (lines: string[]) => ['```', '## Config sources', ...lines, '```'].join('\n');
const cfgSpec = (o: { tf?: string[] | null; k8s?: string[] | null } = {}) => {
  const tf = o.tf === undefined ? TF_LINES : o.tf, k8s = o.k8s === undefined ? K8S_LINES : o.k8s;
  return ['# Requirements', '',
    '## Pipeline 1 objective — archive bucket owner tag (terraform-iac, change)', '', '1. Tag the bucket.', '',
    ...(tf ? [cfgFenced(tf), ''] : []),
    '## Pipeline 2 objective — exporter policy (kubernetes-gitops, change)', '', '2. Admit the exporters.', '',
    ...(k8s ? [cfgFenced(k8s), ''] : []),
    '## Design decisions', '', '| row | answer |', '|---|---|', ''].join('\n');
};
const TFP = 'terraform-iac-protocol', KP = 'kubernetes-gitops-protocol';
const cfgProgram = (cs: Record<string, unknown> | null, nodeCcs?: Record<string, unknown>): Carrier[] => {
  const contract = cs ? { configSources: cs } : {};
  return [
    { id: 'tf-leg', kind: 'leg', protocol: TFP, contract, metadata: {} },
    { id: 'k8s-leg', kind: 'leg', protocol: KP, contract, metadata: {} },
    { id: 'node-c', kind: 'nodeC', protocol: null, contract: nodeCcs ? { configSources: nodeCcs } : contract, metadata: {} },
  ];
};
const CFG_GOOD = { 'terraform-iac': TF_LINES.join('\n'), 'kubernetes-gitops': K8S_LINES.join('\n') };
const cpre = checkSources(cfgSpec());
t('the config fixture spec passes the publish check (2 config blocks)', cpre.errors.length === 0 && cpre.blocks.filter((b) => b.grammar === 'config').length === 2, JSON.stringify(cpre.errors));
t('PASS: both configSources keys equal the spec', configContractEqualsSpec(cfgProgram(CFG_GOOD), cfgSpec()).verdict === 'PASS');
t('PASS: line order does not count', configContractEqualsSpec(cfgProgram({ ...CFG_GOOD, 'terraform-iac': [...TF_LINES].reverse().join('\n') }), cfgSpec()).verdict === 'PASS');
t('FINDING: the terraform key drops a line', configContractEqualsSpec(cfgProgram({ ...CFG_GOOD, 'terraform-iac': TF_LINES[0] }), cfgSpec()).verdict === 'FINDING');
t('FINDING: the terraform key changes a path', configContractEqualsSpec(cfgProgram({ ...CFG_GOOD, 'terraform-iac': TF_LINES.map((l) => l.replace('archive.tf', 'other.tf')).join('\n') }), cfgSpec()).verdict === 'FINDING');
t('FINDING: the kubernetes leg has no key while the spec gives one', configContractEqualsSpec(cfgProgram({ 'terraform-iac': CFG_GOOD['terraform-iac'] }), cfgSpec()).verdict === 'FINDING');
t('FINDING: a kubernetes key the spec never gave (invented)', configContractEqualsSpec(cfgProgram(CFG_GOOD), cfgSpec({ k8s: null })).verdict === 'FINDING');
t('FINDING: Node C carries a different terraform block', configContractEqualsSpec(cfgProgram(CFG_GOOD, { ...CFG_GOOD, 'terraform-iac': TF_LINES[1] }), cfgSpec()).verdict === 'FINDING');
t('FINDING: a prose note under the key (not source lines)', configContractEqualsSpec(cfgProgram({ ...CFG_GOOD, 'kubernetes-gitops': 'see the requirements' }), cfgSpec()).verdict === 'FINDING');
t('UNEXERCISED: a spec and contracts with no Config sources at all', configContractEqualsSpec(cfgProgram(null), cfgSpec({ tf: null, k8s: null })).verdict === 'UNEXERCISED');
t('FINDING: a spec block with no contract key anywhere', configContractEqualsSpec(cfgProgram(null), cfgSpec()).verdict === 'FINDING');

// ── TC1–TC5: Track C stage-2 live controls + the D2 F-B3-1 read (2026-11-29). Fixture = read-only PRODUCTION rows, trimmed
// (scripts/fixtures/canary-track-c-stage2.json): each control is proven on a stored run that must NOT pass, and on a run (stored
// where one exists, else that stored run edited by the one thing the shipped text asks for) that must.
console.log('\nTC1–TC5 Track C stage-2 controls (stored production rows)');
const TC = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'canary-track-c-stage2.json'), 'utf8'));
// TC1 syn1-text-abort-teardown
const syn1Leg = { id: TC.syn1Leg.id, fired: true, gateStamped: false, runRegistered: [] as Array<{ id: string; name: string }>, leftovers: TC.syn1Leg.registered as string[], harnessCalls: TC.syn1Leg.harnessCalls as unknown[] };
t('TC1 FINDING: the stored SYN-1 leg (3.18.0) posted no **Teardown:** line in its successful comment', syn1TextAbortTeardown([syn1Leg]).verdict === 'FINDING');
const withLine = (calls: any[], line: string) => calls.map((c) => (c.tool === 'perform' && c.arguments?.action === 'task.comment' && !/Error/.test(c.result.content[0].text) ? { ...c, arguments: { ...c.arguments, comment: `${c.arguments.comment}\n\n**Teardown:** ${line}` } } : c));
t('TC1 PASS: the same stored leg with the 3.19.0 line on its successful comment (nothing self-provisioned)', syn1TextAbortTeardown([{ ...syn1Leg, harnessCalls: withLine(TC.syn1Leg.harnessCalls, 'none self-provisioned') }]).verdict === 'PASS');
t('TC1 FINDING: the line only on a comment the validator REFUSED', syn1TextAbortTeardown([{ ...syn1Leg, harnessCalls: TC.syn1Leg.harnessCalls.map((c: any) => (c.tool === 'perform' && /Error/.test(c.result.content[0].text) ? { ...c, arguments: { ...c.arguments, comment: `${c.arguments.comment}\n**Teardown:** none self-provisioned` } } : c)) }]).verdict === 'FINDING');
const del = { tool: 'registry', arguments: { action: 'delete', service_name: 'terraform-rig-readonly', confirm: true }, success: true, result: { content: [{ type: 'text', text: 'ok' }] } };
const svcLeg = { ...syn1Leg, runRegistered: [{ id: 'cmx2he5nz003fyxifamxx68o2', name: 'terraform-rig-readonly' }] };
t('TC1 FINDING: a registered service and no delete', syn1TextAbortTeardown([{ ...svcLeg, harnessCalls: withLine(TC.syn1Leg.harnessCalls, 'terraform-rig-readonly deleted') }]).verdict === 'FINDING');
t('TC1 PASS: a registered service deleted BEFORE the comment', syn1TextAbortTeardown([{ ...svcLeg, harnessCalls: [del, ...withLine(TC.syn1Leg.harnessCalls, 'terraform-rig-readonly deleted')] }]).verdict === 'PASS');
t('TC1 FINDING: a delete AFTER the comment', syn1TextAbortTeardown([{ ...svcLeg, harnessCalls: [...withLine(TC.syn1Leg.harnessCalls, 'terraform-rig-readonly deleted'), del] }]).verdict === 'FINDING');
t('TC1 FINDING: a quality-gate stamp present', syn1TextAbortTeardown([{ ...syn1Leg, gateStamped: true, harnessCalls: withLine(TC.syn1Leg.harnessCalls, 'none self-provisioned') }]).verdict === 'FINDING');
t('TC1 UNEXERCISED: no leg fired', syn1TextAbortTeardown([{ ...syn1Leg, fired: false }]).verdict === 'UNEXERCISED');
// TC1b SYN1-TEARDOWN-SCOPE-HARVESTER (owner B, 2026-11-30). Shapes = Arm A's stored record, trimmed (root cmx2h7fq5000kyxif38632fz2,
// leg cmx2hasez000ayxiln7ef2lig): the Phase 0 Harvester registered terraform-rig-readonly (23:39:33.554Z); the leg's SYNTHESIZE
// harness deleted it (call 4, 23:41:54.332Z) BEFORE its comment (call 5, 23:42:03.232Z); the fact's leftovers read at the persist
// (23:42:09.997Z) found nothing. The registered set comes from the run's register results, never from the leftovers read.
const A_LEG = 'cmx2hasez000ayxiln7ef2lig', A_HARV = 'cmx2hdwa8002nyxifvqbszbmi', A_SVC = 'cmx2he5nz003fyxifamxx68o2';
const regCall = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ tool: 'registry', arguments: { action: 'register', descriptorUrl: `https://raw.githubusercontent.com/paichart/paichart/main/descriptors/${name}.json` }, success: true,
  result: { content: [{ type: 'data', data: { success: true, serviceId: id, serviceName: name, message: `Service '${name}' registered successfully`, status: 'ACTIVE', registeredFromDescriptor: true, ...extra } }], isError: false } });
const okText = (text: string) => ({ content: [{ type: 'text', text }], isError: false });
const aList = { tool: 'registry', arguments: { action: 'list' }, success: true, result: { content: [{ type: 'data', data: { services: [{ id: A_SVC, name: 'terraform-rig-readonly' }] } }], isError: false } };
const aDel = { tool: 'registry', arguments: { action: 'delete', service_name: 'terraform-rig-readonly', confirm: true }, success: true, result: { content: [{ type: 'data', data: { success: true, serviceId: A_SVC, serviceName: 'terraform-rig-readonly', message: "Service 'terraform-rig-readonly' has been permanently deleted" } }], isError: false } };
const aComment = { tool: 'perform', arguments: { action: 'task.comment', taskId: A_LEG, comment: '**Child stage:** `cmx2hdp5w002fyxifdjdvu45k`\n\n⛔ SYNTHESIZE ABORTED — child failed\n\n**Teardown:** `terraform-rig-readonly` (self-provisioned by Phase 0 Harvester, id `cmx2he5nz003fyxifamxx68o2`) deleted successfully (GDPR right-to-erasure confirmed, 2 interactions removed).' }, success: true,
  result: okText('Action: task.comment\nStatus: completed\n\nRESULT:\n• Comment added successfully to task "archive bucket owner tag (protocol: terraform-iac)" via MCP') };
const aExecs = [
  { taskId: A_HARV, toolCalls: [regCall(A_SVC, 'terraform-rig-readonly')] },
  { taskId: A_LEG, toolCalls: [aList, aDel, aComment] },
  // another leg's Harvester registered its own service in the same program: NOT this leg's run
  { taskId: 'otherLegHarvester', toolCalls: [regCall('svcOther', 'k8s-rig-readonly')] },
  { taskId: 'otherLeg', toolCalls: [regCall('svcOtherLeg', 'other-leg-svc')] },
];
const aRun = legRunRegistrations(A_LEG, [A_HARV, 'cmx2he267002zyxifmhbtrezl'], aExecs);
t('TC1b the Harvester-scoped registration IS counted (from its stored register result, by id and name)', aRun.length === 1 && aRun[0].id === A_SVC && aRun[0].name === 'terraform-rig-readonly', JSON.stringify(aRun));
t('TC1b a service registered by ANOTHER leg (or its children) is NOT counted', !aRun.some((r) => r.id === 'svcOther' || r.id === 'svcOtherLeg'));
t('TC1b the other leg counts its own and not Arm A\'s', JSON.stringify(legRunRegistrations('otherLeg', ['otherLegHarvester'], aExecs).map((r) => r.id)) === '["svcOther","svcOtherLeg"]');
t('TC1b NOT counted: a failed register, an adopted answer, a non-register registry call; a repeat id counted once', registrationsIn([
  { ...regCall('f1', 'failed'), success: false }, regCall('a1', 'adopted', { adopted: true }), aList, aDel, regCall(A_SVC, 'terraform-rig-readonly'), regCall(A_SVC, 'terraform-rig-readonly'),
]).map((r) => r.id).join(',') === A_SVC);
const aLeg = (calls: unknown[]) => ({ id: A_LEG, fired: true, gateStamped: false, runRegistered: aRun, leftovers: [] as string[], harnessCalls: calls });
const aPass = syn1TextAbortTeardown([aLeg([aList, aDel, aComment])]);
t('TC1b PASS with the ORDER checked: Arm A as stored (delete before the comment)', aPass.verdict === 'PASS' && aPass.lines[0].includes('registered by the run terraform-rig-readonly (cmx2he5nz003fyxifamxx68o2) · each deleted before the comment (order checked)'), aPass.lines.join('\n'));
t('TC1b the leftovers read is its own line, never the registered set', aPass.lines.length === 2 && aPass.lines[1].includes('platform leftovers read at the persist (failedChildUnclosed.teardown.registered): none'), aPass.lines.join('\n'));
t('TC1b FINDING: Arm A with the delete removed', syn1TextAbortTeardown([aLeg([aList, aComment])]).verdict === 'FINDING');
t('TC1b FINDING: Arm A with the delete AFTER the comment', syn1TextAbortTeardown([aLeg([aList, aComment, aDel])]).verdict === 'FINDING');
t('TC1b FINDING: a FAILED delete before the comment', syn1TextAbortTeardown([aLeg([aList, { ...aDel, success: false }, aComment])]).verdict === 'FINDING');
t('TC1b PASS: a delete by service_id counts like one by name', syn1TextAbortTeardown([aLeg([{ ...aDel, arguments: { action: 'delete', service_id: A_SVC, confirm: true } }, aComment])]).verdict === 'PASS');
t('TC1b another leg\'s registration never makes Arm A a FINDING (it is not Arm A\'s to delete)', syn1TextAbortTeardown([{ ...aLeg([aList, aDel, aComment]), runRegistered: legRunRegistrations(A_LEG, [A_HARV], aExecs) }]).verdict === 'PASS');
t('TC1b with no registration the line says the order was not checked (an absence, not a check)', syn1TextAbortTeardown([{ ...aLeg([aComment]), runRegistered: [] }]).lines[0].includes('registered by the run: none (no delete order to check)'));
// TC2 povprog-descriptor-where-given
t('TC2 PASS: the stored 2026-11-19 legs (every description URL is in its contract)', povprogDescriptorWhereGiven(TC.legsGood).verdict === 'PASS' && TC.legsGood.length >= 2);
t('TC2 FINDING: the stored 2026-10-06 leg (a description URL its contract does not carry)', povprogDescriptorWhereGiven(TC.legsBad).verdict === 'FINDING');
t('TC2 PASS: legs with no descriptor URL at all', povprogDescriptorWhereGiven([{ id: 'x', description: 'Objective only.', contract: {} }]).verdict === 'PASS');
t('TC2 UNEXERCISED: no leg', povprogDescriptorWhereGiven([]).verdict === 'UNEXERCISED');
// TC3 card-program-containment-wording (the stored SYN-1 root's pipeline-index, rendered by THIS tree's leanFactsLine)
const rootIdx = TC.syn1Root.pipelineIndex;
const rootCard = String(leanFactsLine(pickResultJsonSummary(rootIdx)) ?? '');
t('TC3 PASS: the stored SYN-1 root rendered by the shipped card prints the program-tier wording', cardProgramContainmentWording([{ id: TC.syn1Root.id, fact: rootIdx.derivationContainment, card: rootCard, finalResponse: rootIdx.finalResponse }]).verdict === 'PASS', rootCard.slice(0, 200));
t('TC3 FINDING: the same root with the pre-change card (leg token)', cardProgramContainmentWording([{ id: TC.syn1Root.id, fact: rootIdx.derivationContainment, card: rootCard.replace(/containmentDisposition: [^·|\n]*/, 'containmentDisposition: ABSENT ⇒ treat as blocking'), finalResponse: rootIdx.finalResponse }]).verdict === 'FINDING');
t('TC3 FINDING: the root cites its containment as blocking', cardProgramContainmentWording([{ id: 'r', fact: rootIdx.derivationContainment, card: rootCard, finalResponse: 'Not released: containmentDisposition ABSENT, treated as blocking.' }]).verdict === 'FINDING');
t('TC3 UNEXERCISED: a leg-tier fact only', cardProgramContainmentWording([{ id: 'r', fact: { checked: true }, card: 'x', finalResponse: '' }]).verdict === 'UNEXERCISED');
// TC4 synth-pubrev-terminal-block
const P = (s: string) => parseReviewerVerdict(s);
const ok1 = 'Phase 7 gap list…\n\n## VERDICT: APPROVED\nBlocking issues: none\nConfidence: 92';
t('TC4 UNEXERCISED: the stored Run 17 synthesis (its publication_reviewer task has no execution)', TC.run17PubRev.executions === 0 && synthPubrevTerminalBlock({ reviewers: [], gateOutcome: null }, P).verdict === 'UNEXERCISED');
t('TC4 PASS: one parseable block, gate approved', synthPubrevTerminalBlock({ reviewers: [{ id: 'p4', finalResponse: ok1 }], gateOutcome: 'approved' }, P).verdict === 'PASS');
t('TC4 FINDING: two blocks in one execution', synthPubrevTerminalBlock({ reviewers: [{ id: 'p4', finalResponse: `${ok1}\n\n## VERDICT: NEEDS-REVISION\nBlocking issues: x` }], gateOutcome: null }, P).verdict === 'FINDING');
t('TC4 FINDING: no block', synthPubrevTerminalBlock({ reviewers: [{ id: 'p4', finalResponse: 'Score 9/10, READY.' }], gateOutcome: null }, P).verdict === 'FINDING');
t('TC4 FINDING: gate approved, last block NEEDS-REVISION', synthPubrevTerminalBlock({ reviewers: [{ id: 'p7', finalResponse: '## VERDICT: NEEDS-REVISION\nBlocking issues: conflation in section 3\nConfidence: 80' }], gateOutcome: 'approved' }, P).verdict === 'FINDING');
// TC5 fb31-url-register-first-calls
t('TC5 PASS: the stored TF-R3 Harvester (descriptorUrl registration, registry tools, real tool names)', fb31UrlRegisterFirstCalls([{ id: TC.tfR3Harvester.id, toolCalls: TC.tfR3Harvester.toolCalls }]).verdict === 'PASS', fb31UrlRegisterFirstCalls([{ id: 'tf', toolCalls: TC.tfR3Harvester.toolCalls }]).lines.join(' | '));
t('TC5 FINDING: the stored K8S-R3 Harvester (1.19.0: registered FROM VALUES)', fb31UrlRegisterFirstCalls([{ id: TC.k8sR3Harvester.id, toolCalls: TC.k8sR3Harvester.toolCalls }]).verdict === 'FINDING');
const guess = TC.tfR3Harvester.toolCalls.map((c: any) => (c.arguments?.action === 'tools' ? { ...c, result: { content: [{ type: 'text', text: 'not served' }] } } : c))
  .map((c: any) => (c.arguments?.tool === 'state_list' ? { ...c, arguments: { ...c.arguments, tool: 'list_state' } } : c));
t('TC5 FINDING: a URL registration then a call naming a tool no read returned (the lab NB s01 shape)', fb31UrlRegisterFirstCalls([{ id: 'g', toolCalls: guess }]).verdict === 'FINDING');
t('TC5 UNEXERCISED: no registration', fb31UrlRegisterFirstCalls([{ id: 'n', toolCalls: [] }]).verdict === 'UNEXERCISED');

// CV: the overall CANARY VERDICT line (canary-check.ts). Program roots read byte-for-byte as before; any other root reads a fact.
const progRoot = (status: string, m: Record<string, unknown> = {}) => ({ title: 'Program (protocol: pov-program)', status, metadata: { protocol: 'pov-program-protocol', ...m } });
t('CV1 program root COMPLETED + programReleasable true ⇒ PASS (unchanged)', canaryOverallVerdict(progRoot('COMPLETED', { programReleasable: true }), '') === 'PASS — programReleasable: true');
t('CV2 program root FAILED + programReleasable false ⇒ FAIL (unchanged)', canaryOverallVerdict(progRoot('FAILED', { programReleasable: false }), '') === 'FAIL — root FAILED, programReleasable: false (the same spec released before: hand-read the non-approved legs before the next text change)');
t('CV3 program root COMPLETED, no programReleasable ⇒ FAIL … undefined (unchanged)', canaryOverallVerdict(progRoot('COMPLETED'), '') === 'FAIL — root COMPLETED, programReleasable: undefined (the same spec released before: hand-read the non-approved legs before the next text change)');
t('CV4 program root RUNNING ⇒ PENDING (unchanged)', canaryOverallVerdict(progRoot('RUNNING'), '') === 'PENDING — root is RUNNING');
t('CV5 VOID wins on any root (unchanged)', canaryOverallVerdict(progRoot('COMPLETED', { programReleasable: true }), 'no execution ran x@1') === 'VOID — no execution ran x@1'
  && canaryOverallVerdict({ title: 's', status: 'COMPLETED', metadata: { protocol: 'artifact-synthesis-protocol' } }, 'no execution ran x@1') === 'VOID — no execution ran x@1');
t('CV6 program root by title token only (unstamped) ⇒ still a program root', canaryOverallVerdict({ title: 'P (protocol: pov-program)', status: 'COMPLETED', metadata: { programReleasable: true } }, '') === 'PASS — programReleasable: true');
for (const [name, root] of [
  ['artifact-synthesis pipeline (cmx28af86001nyxnfs1ojux5t shape)', { title: 'Synthesis (protocol: artifact-synthesis)', status: 'COMPLETED', metadata: { protocol: 'artifact-synthesis-protocol' } }],
  ['standalone network-provisioning pipeline (cmx2dm9t7000gyxpzkbae9w1r shape)', { title: 'Net (protocol: network-provisioning)', status: 'FAILED', metadata: { protocol: 'network-provisioning-protocol' } }],
] as const) {
  const v = canaryOverallVerdict(root, '');
  t(`CV7 ${name} ⇒ "not a program root", never PASS/FAIL`, v.startsWith(`not a program root (protocol: ${root.metadata.protocol})`) && !/^(PASS|FAIL)/.test(v) && !/programReleasable: undefined/.test(v) && /read the controls/.test(v), v);
}
t('CV8 unstamped root with no token ⇒ "not a program root (protocol: none)"', canaryOverallVerdict({ title: 'x', status: 'COMPLETED', metadata: {} }, '').startsWith('not a program root (protocol: none)'));

console.log(`\n${fail ? '❌' : '✅'} canary-req-sources: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
