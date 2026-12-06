/**
 * Leg replay lab — L-2, the VARIANT binding (PLATFORM-HELD-BYTES Stage B plan §4; model-evaluation lane §1.3 L-2).
 *
 * An arm runs the held variant when its variant spec names `protocolName` + `protocolSource: 'commit:<sha>'`:
 *   - the protocol TEXT is the SEED FILE at that commit rendered over TODAY's `lib/` (`protocolTextAtCommit` rewrites the seed's
 *     `../lib/` imports to the working tree), so no production DRAFT row is needed. ⚠️ `commit:<sha>` therefore pins the seed's
 *     variant WIRING (version, base entry, the `PROTOCOLS.push`), NOT the lib-built text (`buildHeldVariant`, `HELD_EDIT_CLAUSE`
 *     live in lib). A §5 re-assert must render at the commit being SHIPPED — a scratch copy of the experiment with
 *     `protocolSource: commit:<that sha>` — never the tracked experiment.json alone (push-2 code review ME-P2-1). The lab refuses unless the obs base at that
 *     commit is byte-identical to the experiment's pinned baseline obs text (D-L: the base the variant was built over is the one
 *     the `base` arm runs).
 *   - a DEEP COPY of the node's snapshot is REBOUND: the leg's `metadata.protocol` stamp and its title token, and each leg-role
 *     template the snapshot carries (Author, Reviewer) — `metadata.protocol`, `name`, `constraints` — to the variant template
 *     built by the variant seed's own `buildHeldTemplateRow` (never by running a seed). The template promptTemplate is unchanged:
 *     the variant templates reuse the base roles' guidance (pinned by test-held-variant-protocol).
 * Nothing in the cached snapshot is written; the copy lives for the run.
 */
import { createHash } from 'crypto';
import { HELD_VARIANT_TEMPLATE_NAMES } from '../../lib/agents/harness/held-bytes/variant-protocol';
import { HELD_VARIANT_PROTOCOL, HELD_OBS_PROTOCOL } from '../../lib/agents/harness/held-bytes/variant';
import { protocolTextAtCommit } from './protocol-history';
import type { Snapshot } from './snapshot';
import type { ProtocolText } from './rebuild';

const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const BASE_NAME = 'observability-config-protocol';

/** The variant's text at `commit`, refusing unless that commit's obs base equals the pinned baseline text. */
export function heldVariantProtocolAt(protocolName: string, protocolSource: string, pinnedBaseline: { text: string; version: string }): ProtocolText {
  const m = /^commit:([0-9a-f]{7,40})$/.exec(protocolSource);
  if (!m) throw new Error(`protocolSource must be commit:<sha>, got ${protocolSource}`);
  const base = protocolTextAtCommit(BASE_NAME, m[1]);
  if (sha(base.text) !== sha(pinnedBaseline.text) || base.version !== pinnedBaseline.version) {
    throw new Error(`L-2: obs at ${m[1].slice(0, 12)} (${base.version}, ${sha(base.text).slice(0, 12)}) is not the pinned baseline (${pinnedBaseline.version}, ${sha(pinnedBaseline.text).slice(0, 12)}) — the variant would not be built over the base the base arm runs (D-L)`);
  }
  const v = protocolTextAtCommit(protocolName, m[1]);
  return { name: protocolName, version: v.version, text: v.text, source: `${protocolSource}` };
}

/** The key order a jsonb column serves an object in (shorter keys first, then bytewise) — what a SEEDED variant row returns.
 *  The production rows the snapshot carries already come back in this order; the seed's own literal order is not it. */
export function jsonbKeyOrder<T extends Record<string, unknown>>(o: T): T {
  const keys = Object.keys(o).sort((a, b) => (Buffer.byteLength(a) - Buffer.byteLength(b)) || Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return Object.fromEntries(keys.map((k) => [k, o[k]])) as T;
}

export interface VariantBindingReport { legTitle: string | null; legProtocol: string; templates: Array<{ role: 'author' | 'reviewer'; from: string; to: string; constraintsSha256: string }> }

/**
 * held-k8s step 3 (L-K-e, L-K2): a JOINED domain is held-capable under its OWN protocol name (`HELD_JOIN_VERSIONS`), so there is
 * no variant to bind. A deep copy keeps the leg's protocol stamp and title; each leg-role template the snapshot carries (Author,
 * Reviewer — or an Architect node's own template) takes the `constraints` the domain's OWNING seed builds in THIS tree
 * (`buildTemplateRow`, the function the seed writes the row with — never by running the seed), in jsonb key order. The template
 * promptTemplate is unchanged (step 3 moves constraints and descriptions only; a description never renders). Refuses a template
 * the seed does not own, and a leg whose protocol is not held-capable in this tree's `lib/` (the join line is the code lever).
 */
export function snapshotWithHeldJoin(snap: Snapshot, seedModule: string): { snap: Snapshot; report: VariantBindingReport } {
  const copy: Snapshot = JSON.parse(JSON.stringify(snap));
  if (!copy.leg) throw new Error('L-K-e: the snapshot carries no leg');
  const { isHeldCapableLeg } = require('../../lib/agents/harness/held-bytes/variant') as { isHeldCapableLeg: (l: { title?: string | null; metadata?: unknown }) => boolean };
  if (!isHeldCapableLeg(copy.leg)) throw new Error(`L-K-e: leg ${copy.leg.id} (${copy.leg.metadata?.protocol ?? copy.leg.title}) is not held-capable in this tree — a heldJoinSeed arm needs the join line (HELD_JOIN_VERSIONS)`);
  if (!/^seed-[a-z0-9-]+-templates$/.test(seedModule)) throw new Error(`L-K-e: heldJoinSeed must name a scripts/seed-*-templates module, got ${seedModule}`);
  const seed = require(`../${seedModule}`) as { TEMPLATES?: Array<Record<string, any>>; buildTemplateRow?: (t: any) => Record<string, any> };
  if (!Array.isArray(seed.TEMPLATES) || typeof seed.buildTemplateRow !== 'function') throw new Error(`L-K-e: ${seedModule} does not export TEMPLATES + buildTemplateRow (the V-0 shape)`);
  const templates: VariantBindingReport['templates'] = [];
  for (const role of ['author', 'reviewer'] as const) {
    const t = copy[role]?.template;
    if (!t) continue;
    const spec = seed.TEMPLATES.find((x) => x.name === t.name);
    if (!spec) throw new Error(`L-K-e: ${seedModule} owns no template named "${t.name}" (${role})`);
    const row = seed.buildTemplateRow(spec);
    t.constraints = jsonbKeyOrder(row.constraints);
    templates.push({ role, from: String(t.name), to: String(t.name), constraintsSha256: sha(JSON.stringify(row.constraints)) });
  }
  return { snap: copy, report: { legTitle: copy.leg.title ?? null, legProtocol: String(copy.leg.metadata?.protocol ?? ''), templates } };
}

/** NB1 (2026-11-07, owner G15): a TEMPLATE-CONSTRAINT lever for a non-held arm. Each leg-role template the snapshot carries takes the
 *  constraints its OWNING seed builds in THIS tree (`buildTemplateRow`, never by running the seed), in jsonb key order — the same binding
 *  as the held join without the held-capable precondition (a value leg is never held). Refuses a template the seed does not own. Returns
 *  per role the RELEASED (snapshot) and CANDIDATE (seed) constraints, which text reach compares. */
export function snapshotWithSeedConstraints(snap: Snapshot, seedModule: string): { snap: Snapshot; report: VariantBindingReport; constraints: Record<'author' | 'reviewer', { released: Record<string, unknown> | null; candidate: Record<string, unknown> | null }> } {
  const copy: Snapshot = JSON.parse(JSON.stringify(snap));
  if (!/^seed-[a-z0-9-]+-templates$/.test(seedModule)) throw new Error(`constraintsSeed must name a scripts/seed-*-templates module, got ${seedModule}`);
  const seed = require(`../${seedModule}`) as { TEMPLATES?: Array<Record<string, any>>; buildTemplateRow?: (t: any) => Record<string, any> };
  if (!Array.isArray(seed.TEMPLATES) || typeof seed.buildTemplateRow !== 'function') throw new Error(`${seedModule} does not export TEMPLATES + buildTemplateRow (the V-0 shape)`);
  const templates: VariantBindingReport['templates'] = [];
  const constraints = { author: { released: null, candidate: null }, reviewer: { released: null, candidate: null } } as Record<'author' | 'reviewer', { released: Record<string, unknown> | null; candidate: Record<string, unknown> | null }>;
  for (const role of ['author', 'reviewer'] as const) {
    const t = copy[role]?.template;
    if (!t) continue;
    const spec = seed.TEMPLATES.find((x) => x.name === t.name);
    if (!spec) throw new Error(`constraintsSeed: ${seedModule} owns no template named "${t.name}" (${role})`);
    const row = seed.buildTemplateRow(spec);
    constraints[role] = { released: (t.constraints as Record<string, unknown>) ?? null, candidate: row.constraints ?? null };
    t.constraints = jsonbKeyOrder(row.constraints);
    templates.push({ role, from: String(t.name), to: String(t.name), constraintsSha256: sha(JSON.stringify(row.constraints)) });
  }
  return { snap: copy, report: { legTitle: copy.leg?.title ?? null, legProtocol: String(copy.leg?.metadata?.protocol ?? ''), templates }, constraints };
}

export function snapshotWithVariantBinding(snap: Snapshot, protocolName: string): { snap: Snapshot; report: VariantBindingReport } {
  const copy: Snapshot = JSON.parse(JSON.stringify(snap));
  if (!copy.leg) throw new Error('L-2: the snapshot carries no leg to rebind');
  // Phase 10 panel D4: the retired variant token is not held-capable in lib, so the LEG is bound under the held-capable obs name (the
  // leaves still bind the variant protocol by template name, so the served text — the measured G1–G3 bytes — is unchanged).
  const legProtocol = protocolName === HELD_VARIANT_PROTOCOL ? HELD_OBS_PROTOCOL : protocolName;
  copy.leg.metadata = { ...(copy.leg.metadata ?? {}), protocol: legProtocol };
  if (typeof copy.leg.title === 'string') copy.leg.title = copy.leg.title.replace(/\(protocol: [a-z0-9-]+\)/, `(protocol: ${legProtocol.replace(/-protocol$/, '')})`);
  const seed = require('../seed-observability-held-templates') as { HELD_TEMPLATES: Array<Record<string, any>>; buildHeldTemplateRow: (t: any) => Record<string, any> };
  const templates: VariantBindingReport['templates'] = [];
  for (const role of ['author', 'reviewer'] as const) {
    const b = copy[role];
    const t = b?.template;
    if (!t) continue;
    const to = HELD_VARIANT_TEMPLATE_NAMES[t.name];
    if (!to) throw new Error(`L-2: ${role} template "${t.name}" has no held variant`);
    const spec = seed.HELD_TEMPLATES.find((x) => x.name === to);
    if (!spec) throw new Error(`L-2: the held seed has no "${to}"`);
    const row = seed.buildHeldTemplateRow(spec);
    const from = String(t.name);
    t.name = to; t.metadata = { ...(t.metadata ?? {}), protocol: protocolName }; t.constraints = jsonbKeyOrder(row.constraints);
    templates.push({ role, from, to, constraintsSha256: sha(JSON.stringify(row.constraints)) });
  }
  return { snap: copy, report: { legTitle: copy.leg.title ?? null, legProtocol, templates } };
}

/**
 * PROGRAM-REPORT-FIDELITY (DESIGN-model-evaluation.md §1.4; AUDIT-PLAN.md C1): the WHOLE-TEMPLATE lever — the Program Report Composer
 * arm. A deep copy of a producer snapshot takes the row the seed module builds in THIS tree for template `name` (`buildTemplateRow`,
 * never by running the seed): the Author template's name, defaultRole, templateType, promptTemplate, constraints (jsonb key order),
 * capabilities, outputSchema and metadata; and `exec.config.agentRole` / `task.agentRole` / `config.systemPrompt` become the row's,
 * as `agent.assign` of that template would make them.
 * ONE LEVER: the arm changes the template, never the execution parameters. Refused when the row's resolved modelParameters differ
 * from the stored execution config in model, maxTokens, temperature, timeout or maxRetries (C1: a 240 s / 2-retry row against a
 * 300 s / 3-retry producer is a second lever) — the model alone may differ when the arm names `authorModel`.
 * Refused when the module does not export the V-0 shape (TEMPLATES + buildTemplateRow) or owns no such row, and when the row would
 * restrict the tool list (`metadata.mcpTools` — that is a lever to pre-register by name, not bound silently).
 */
export interface SeedTemplateBindingReport { module: string; name: string; from: string; to: string; role: { from: string | null; to: string }; /** the arm's declared model equals the row's model (null: the arm declares none, so the stored model = the row's was checked) */ armModelIsRow?: boolean | null; rowModel?: unknown; promptTemplateSha256: string; constraintsSha256: string;
  params: Record<'model' | 'maxTokens' | 'temperature' | 'timeout' | 'maxRetries', { stored: unknown; row: unknown }> }
export const SEED_TEMPLATE_PARAM_KEYS = ['model', 'maxTokens', 'temperature', 'timeout', 'maxRetries'] as const;
export function snapshotWithSeedTemplate(snap: Snapshot, seedModule: string, name: string, opts: { authorModel?: string | null; seed?: { TEMPLATES?: Array<Record<string, any>>; buildTemplateRow?: (t: any) => Record<string, any> } } = {}): { snap: Snapshot; report: SeedTemplateBindingReport } {
  if (!/^seed-[a-z0-9-]+-templates$/.test(seedModule)) throw new Error(`templateSeed must name a scripts/seed-*-templates module, got ${seedModule}`);
  const seed = opts.seed ?? (require(`../${seedModule}`) as { TEMPLATES?: Array<Record<string, any>>; buildTemplateRow?: (t: any) => Record<string, any> });
  if (!Array.isArray(seed.TEMPLATES) || typeof seed.buildTemplateRow !== 'function') throw new Error(`templateSeed: ${seedModule} does not export TEMPLATES + buildTemplateRow (the V-0 shape)`);
  const spec = seed.TEMPLATES.find((x) => x.name === name);
  if (!spec) throw new Error(`templateSeed: ${seedModule} owns no template named "${name}" (rows: ${seed.TEMPLATES.map((x) => x.name).join(', ')})`);
  const row = seed.buildTemplateRow(spec);
  const copy: Snapshot = JSON.parse(JSON.stringify(snap));
  const b = copy.author;
  const t = b.template;
  if (!t) throw new Error('templateSeed: the snapshot carries no Author template row');
  const cfg = (b.exec.config ?? {}) as Record<string, any>;
  const mp = ((row.metadata as any)?.modelParameters ?? {}) as Record<string, unknown>;
  if (Array.isArray((row.metadata as any)?.mcpTools)) throw new Error(`templateSeed: "${name}" restricts the tool list (metadata.mcpTools) — a tool lever must be pre-registered by name, not bound silently`);
  const params = Object.fromEntries(SEED_TEMPLATE_PARAM_KEYS.map((k) => [k, { stored: cfg[k], row: mp[k] }])) as SeedTemplateBindingReport['params'];
  const differ = SEED_TEMPLATE_PARAM_KEYS.filter((k) => !(k === 'model' && opts.authorModel) && JSON.stringify(params[k].stored) !== JSON.stringify(params[k].row));
  // MODEL SWITCH (2026-12-06): an arm that names its model is bound with THAT model (the recorded Sonnet arms keep rebuilding after the
  // row moved to Opus); the report says whether the arm's model is the row's (the arm that ships must equal the row exactly).
  const armModelIsRow = opts.authorModel ? opts.authorModel === mp.model : null;
  if (differ.length) throw new Error(`templateSeed: "${name}" changes execution parameters, not only the template — ${differ.map((k) => `${k} ${JSON.stringify(params[k].stored)} → ${JSON.stringify(params[k].row)}`).join(', ')} (one lever: match the stored producer, or name the model change as authorModel)`);
  const from = String(t.name);
  t.name = row.name; t.defaultRole = row.defaultRole; t.templateType = row.templateType; t.promptTemplate = row.promptTemplate;
  t.constraints = jsonbKeyOrder(row.constraints ?? {}); t.capabilities = row.capabilities ?? null; t.outputSchema = row.outputSchema ?? null; t.metadata = row.metadata ?? null;
  const roleFrom = (cfg.agentRole as string | undefined) ?? null;
  b.exec.config = { ...cfg, agentRole: row.defaultRole, systemPrompt: row.promptTemplate };
  b.task.agentRole = row.defaultRole;
  return { snap: copy, report: { module: seedModule, name, from, to: String(row.name), role: { from: roleFrom, to: String(row.defaultRole) }, promptTemplateSha256: sha(String(row.promptTemplate)), constraintsSha256: sha(JSON.stringify(row.constraints ?? {})), params, armModelIsRow, rowModel: mp.model } };
}
