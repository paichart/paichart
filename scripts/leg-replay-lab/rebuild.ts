/**
 * Leg replay lab — REBUILD a persisted execution's exact prompt with the PLATFORM'S OWN builders.
 *
 * Nothing here composes prompt text. Every byte comes from the shipping functions the engine calls
 * (agentExecutionEngine.ts `executeAgent` → `buildAgentPrompt` / `buildSystemPrompt`):
 *   user   = buildAgentPromptBody(task, enhancedConfig, enhancedContext)            (§1–§8 + Output Requirements)
 *   system = buildSystemPromptInjectionBlocks(base, ctx, db, logger)                (rules + protocol + harness + base
 *            where base = resolvePromptPlaceholders(promptTemplate, role, buildContextSummary(task))   + constraints
 *                         + buildHubToolGuidance(...) when the tool list holds `services`               + scope check)
 *   tools  = the engine's mcpFunctions loop over CONSOLIDATED_SCHEMAS (zodToJsonSchema, jsonSchema7) + READ_MORE_FUNCTION_DEF
 *
 * What the lab supplies is only the DATA those functions read, taken from the persisted execution:
 *   - `exec.config` — the config FROZEN at execution create (agent-execution-create.ts): `config.inputContext` is the
 *     authoritative chained context for THIS execution (BC-T6-1), and `config.prompt` is the user §1 Directive. What
 *     `config.prompt` HOLDS depends on the era (see `directiveProvenance`):
 *       · PRE-FIX (TEMPLATE-SENT-TWICE, before fix A 2026-10-07): a task with no prompt of its own froze the RAW
 *         template `promptTemplate` there (the config builders' fallback) — so the frozen copy is also the best record
 *         of the template as it stood at run time, and the lab uses it for the system base too.
 *       · POST-FIX: absent for such a task (§1 synthesizes "As a <role>, complete…"); the system base is the template row.
 *       · OWN PROMPT (either era): the task's own directive — §1 only; the system base is the template row, exactly as
 *         the engine resolves it (agentExecutionEngine buildSystemPrompt), NEVER the task's prompt.
 *   - the task row and its EXECUTION_TASK_CONTEXT_INCLUDE relations, projected to exactly that select;
 *   - the protocol text — the ONE substitutable input (`protocol.text`), fed through an in-memory
 *     `agentPromptLibrary` so the shipping injection code renders it exactly as it renders the DB row.
 *
 * The remaining approximations are listed by `notes` on every rebuild and in BUILD-REPORT.md.
 */
import { createHash } from 'crypto';
import { buildAgentPromptBody } from '../../lib/agents/harness/build-agent-prompt-body';
import { buildSystemPromptInjectionBlocks, type ProtocolInjectionFact, type InjectionBlock } from '../../lib/services/execution-system-prompt';
import { resolvePromptPlaceholders, buildContextSummary } from '../../lib/services/agentTemplateBuilder/pAIchartUniversalTemplate';
import { deriveMcpToolNames, buildHubToolGuidance } from '../../lib/services/execution-hub-guidance';
import { resolveAgentRole } from '../../lib/services/execution-terminal-persist';
import { resolveTaskProtocol } from '../../lib/agents/harness/program-protocol';
import { READ_MORE_FUNCTION_DEF } from '../../lib/agents/harness/agentic-tool-loop';
import { stripAgentForbiddenActions } from '../../lib/services/mcp/agent-tool-strip';
import { RUNTIME_LIMITS } from '../../lib/validation/runtime-limits';
import type { ExecBlock, Snapshot } from './snapshot';
import { labLeafConfigSourcesReadRule, labLeafConfigSourcesReadRulePastAllowList } from './config-sources-arm';
import { briefTaskFor, insertConfigSourcesReadRule, type ConfigSourcesReadRuleDecision, type ReadRuleAnchor } from '../../lib/agents/harness/config-sources-read-rule';
import { withBriefRulesTask } from '../../lib/agents/harness/brief-rules';
import { labBriefRules, type LabBriefRules, type LabBriefRulesResult } from './brief-rules-lever';
const { CONSOLIDATED_SCHEMAS, TOOL_SCHEMAS } = require('../../lib/mcp/server/config/tool-schemas');
const { zodToJsonSchema } = require('zod-to-json-schema');

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface ProtocolText {
  name: string;
  version: string | null;
  text: string;
  /** Where the text came from — 'prod-row@<ver>', 'file:<path>', 'commit:<sha>', 'candidate:<variant>'. */
  source: string;
}

export interface RebuildOptions {
  /** L-SBPW (2026-12-17): the source-data delimiter nonce, passed to buildAgentPromptBody's TEST-ONLY seam (production draws a fresh
   *  random nonce per render; the lab pins one per arm so the bytes are reproducible). Absent ⇒ the seam is not used. */
  sourceDataNonce?: string;
  /** Replace the template promptTemplate for a guidance candidate. Always the SYSTEM base. §1 follows the node's era:
   *  a PRE-FIX template-fallback node replayed as-run also carries it in §1 (the pre-fix builders would have frozen the
   *  candidate there); a post-fix node, an own-prompt node, or a pre-fix node with `dropTemplateDirective` does not. */
  templatePromptOverride?: string | null;
  /** Replace the chained context (the Reviewer replay passes its patched chainedFrom here). */
  inputContextOverride?: unknown;
  /** Task status at claim. The row now reads COMPLETED; agent-execution-create moves OPEN → IN_PROGRESS at creation. */
  taskStatusAtClaim?: string;
  /** Replay a PRE-FIX template-fallback node AS POST-FIX (TEMPLATE-SENT-TWICE fix A, shipped 2026-10-07): drop the
   *  frozen template copy from the USER body only — §1 then synthesizes "As a <role>, complete…", as production now
   *  does. The SYSTEM prompt is unchanged. A no-op on post-fix and own-prompt nodes (they already replay that way).
   *  Default (false) = AS-RUN fidelity: a pre-fix node replays with the Directive it actually ran under. */
  dropTemplateDirective?: boolean;
  /** Config sources read rule (2026-11-25). Default 'as-run': the rule is inserted into the brief iff the stored execution's own
   *  `protocolInjection.configSourcesReadRule` is true — an execution from before the ship replays without it, byte for byte.
   *  'force-on': render it on a stored execution that ran without it — REFUSED (thrown, by the gate's reason) unless the SHIPPING
   *  gate answers ON for this node (a declared observability Harvester), so it can never put the line where production would not.
   *  'force-on-unlisted' (2026-11-26, the read-rule WIDENING CONTROLS, schedule item 7) — MEASUREMENT ONLY: render it on a Harvester
   *  whose shipping gate refuses it for exactly ONE reason, `protocol-not-on-allow-list`; every other gate condition must still answer
   *  ON (config-sources-arm.ts `labLeafConfigSourcesReadRulePastAllowList`). REFUSED where the gate answers ON (use 'force-on') or
   *  refuses for any other reason. A separate value, never a flag on 'force-on', so no record can read a forced-past-the-allow-list
   *  prompt as one production would render: production renders no rule for an unlisted protocol. */
  configSourcesReadRule?: 'as-run' | 'force-on' | 'force-on-unlisted';
  /** PROGRAM-REPORT-FIDELITY (2026-12-06): `'frozen-config'` — the SYSTEM base is the template copy frozen into `config.systemPrompt`
   *  at execution create, not the current template row. A producer is an `absent`-provenance node, so without this the rebuild
   *  reads TODAY's Technical Writer row: identical today (96/96 stored producers), silently different after the next reseed.
   *  Refused when the execution froze no copy. `templatePromptOverride` (a candidate) still wins over it. */
  systemTemplateFrom?: 'frozen-config';
  /** BRIEF-RULES (2026-12-12, brief-rules-lever.ts): which brief-rules snapshot the child renders — 'as-run' (default; byte for byte as
   *  run), force-on from the stored root, or a pinned brief plant. Rendered by the SHIPPING `withBriefRulesTask` into the description
   *  both builders read, exactly as the engine does. */
  briefRules?: LabBriefRules;
  /** The experiment directory (a briefRules plant file is relative to it). */
  expDir?: string;
}

export interface RebuiltPrompt {
  role: string;
  model: string;
  system: string;
  systemBlocks: InjectionBlock[];
  user: string;
  tools: Array<{ name: string; description: string; parameters: unknown }>;
  toolNames: string[];
  fact: ProtocolInjectionFact;
  maxTokens: number | undefined;
  temperature: number | undefined;
  /** The frozen execution config, handed to the shipping normalizeModelConfig exactly as the engine hands it. */
  llmConfigSource: Record<string, unknown>;
  maxToolTurns: number;
  inputContextSource: 'config.inputContext' | 'task.inputContext' | 'override' | 'none';
  hashes: { system: string; user: string; tools: string; protocol: string | null };
  notes: string[];
  /** Config sources read rule: the shipping gate's answer for this node, whether the rule was inserted into the brief, where, and why. */
  /** BRIEF-RULES: the snapshot source, whether it rendered, and the pinned root sha (force-on / plant). */
  briefRules: Omit<LabBriefRulesResult, 'raw'>;
  configSourcesReadRule: { gate: ConfigSourcesReadRuleDecision; rendered: boolean; source: 'as-run' | 'force-on' | 'force-on-unlisted'; anchor: ReadRuleAnchor | null;
    /** 'force-on-unlisted' only: the shipping decision asked again with the allow-list set aside (ON — every other condition held). */
    pastAllowList?: ConfigSourcesReadRuleDecision & { unlistedProtocol: string } };
}

/**
 * Where the frozen `config.prompt` came from (TEMPLATE-SENT-TWICE). Keyed on the task having NO prompt of its own: the
 * pre-fix builders filled config.prompt from the template exactly then. (An agent.execute overrideConfig.prompt on a
 * prompt-less task is indistinguishable here; it would be classified template-fallback — none in the lab corpus.)
 *   'template-fallback' — pre-fix: config.prompt is the raw template as it stood at run time
 *   'absent'            — post-fix (or never set): §1 synthesizes; the template row is the system base
 *   'own-prompt'        — the task's own directive: §1 only; the template row is the system base
 */
export type DirectiveProvenance = 'template-fallback' | 'absent' | 'own-prompt';
export function directiveProvenance(b: ExecBlock): DirectiveProvenance {
  const cfgPrompt = (b.exec.config ?? {}).prompt;
  if (b.task.prompt) return 'own-prompt';
  return cfgPrompt ? 'template-fallback' : 'absent';
}
/** The template text the run's SYSTEM base was resolved from: the frozen copy for a pre-fix template-fallback node
 *  (the template row may have changed since), else the template row. Guidance candidates are edits of THIS text. */
export function templateTextAsRun(b: ExecBlock): string {
  return directiveProvenance(b) === 'template-fallback' ? String(b.exec.config.prompt) : (b.template?.promptTemplate ?? '');
}

/** Project a snapshot exec block onto the engine's hydrated task shape (EXECUTION_TASK_CONTEXT_INCLUDE). */
export function hydrateTask(b: ExecBlock, status: string): Record<string, any> {
  const t = b.task;
  const pick = (o: any, keys: string[]) => (o ? Object.fromEntries(keys.map((k) => [k, o[k] ?? null])) : null);
  return {
    id: t.id, title: t.title, description: t.description, priority: t.priority, status, type: t.type,
    dueDate: t.due_date ?? null, agentRole: t.agentRole, metadata: t.metadata, inputContext: t.inputContext,
    mcpContext: t.mcpContext, prompt: t.prompt, stageId: t.stage_id, povId: t.pov_id,
    pov: pick(b.pov, ['id', 'title', 'description', 'objective', 'customerName', 'solution', 'status']),
    phase: pick(b.phase, ['id', 'name', 'description', 'type']),
    stage: pick(b.stage, ['id', 'name', 'order']),
    assignee: b.assignee ? { id: b.assignee.id, name: b.assignee.name, email: b.assignee.email } : null,
    team: pick(b.team, ['id', 'name']),
    subTasks: b.subTasks ?? [],
    parentTask: b.parentTask ?? null,
  };
}

export function toolDefs(names: string[]): Array<{ name: string; description: string; parameters: unknown }> {
  const out: Array<{ name: string; description: string; parameters: unknown }> = [];
  for (const name of names) {
    const schema = CONSOLIDATED_SCHEMAS[name] || TOOL_SCHEMAS[name];
    if (!schema) continue; // the engine's getToolDefinitions skips an unresolved name the same way
    let params: unknown;
    try { params = zodToJsonSchema(schema.inputSchema, { target: 'jsonSchema7' }); } catch { params = { type: 'object', properties: {}, additionalProperties: true }; }
    // HUB-P2-2 (G3 entry, 2026-10-16) — LAB SERIES CUT: production strips the agent-forbidden actions + their params at
    // `getToolDefinitions` (the definition's `inputSchema`, before the engine maps it to `parameters`); the lab now applies the
    // SAME function at the same position. Before this, G1/G2 cells (both arms) were offered `held.get`, which no production
    // agent sees — fair between arms, but `hashes.tools` was not the production tools hash. Never re-applied to G1/G2 records.
    const def = stripAgentForbiddenActions({ name, description: schema.description || `MCP tool: ${name}`, inputSchema: params });
    out.push({ name, description: def.description, parameters: def.inputSchema || { type: 'object', properties: {}, required: [] } });
  }
  if (out.length > 0) out.push(READ_MORE_FUNCTION_DEF as any);
  return out;
}

export async function rebuildPrompt(snap: Snapshot, which: 'author' | 'reviewer', protocol: ProtocolText | null, opts: RebuildOptions = {}): Promise<RebuiltPrompt> {
  const b = which === 'author' ? snap.author : snap.reviewer;
  if (!b) throw new Error(`${which}: not in snapshot`);
  const notes: string[] = [];
  const config = { ...(b.exec.config ?? {}) } as Record<string, any>;
  const template = b.template;
  if (!template) throw new Error(`${which}: no template row`);

  const status = opts.taskStatusAtClaim ?? 'IN_PROGRESS';
  const task = hydrateTask(b, status);
  // The engine reads task.inputContext (written by the chainer the moment the execution was created); the frozen
  // config carries the same authoritative value and, unlike the task row, cannot have been rewritten since.
  let inputContextSource: RebuiltPrompt['inputContextSource'] = 'none';
  if (opts.inputContextOverride !== undefined) { task.inputContext = opts.inputContextOverride; inputContextSource = 'override'; }
  else if (config.inputContext !== undefined) { task.inputContext = config.inputContext; inputContextSource = 'config.inputContext'; }
  else if (task.inputContext != null) { inputContextSource = 'task.inputContext'; notes.push('config.inputContext absent — used the CURRENT task.inputContext, which a later re-run may have rewritten'); }

  const provenance = directiveProvenance(b);
  let frozenBase: string | null = null;
  if (opts.systemTemplateFrom === 'frozen-config') {
    if (typeof config.systemPrompt !== 'string' || !config.systemPrompt) throw new Error(`${which} ${b.exec.id}: systemTemplateFrom 'frozen-config' — the execution froze no config.systemPrompt`);
    frozenBase = config.systemPrompt;
  }
  const promptTemplate: string = opts.templatePromptOverride ?? frozenBase ?? templateTextAsRun(b);
  if (opts.templatePromptOverride) notes.push('template promptTemplate OVERRIDDEN (guidance candidate) — system base');
  else if (frozenBase !== null) notes.push('system base = the frozen config.systemPrompt (the template copy taken at execution create)');
  else if (provenance === 'template-fallback') notes.push('pre-fix node: system base = the frozen config.prompt (the template as it stood at run time)');
  else notes.push(`${provenance === 'own-prompt' ? 'own-prompt' : 'post-fix'} node: system base = the CURRENT template row (the run froze no copy of it)`);
  // §1 by era. Only a pre-fix template-fallback node carries template text in the Directive, and only when replayed as-run.
  if (provenance === 'template-fallback') {
    if (opts.dropTemplateDirective) { delete config.prompt; notes.push('replayed AS POST-FIX: template-derived Directive dropped from the user body (§1 synthesized)'); }
    else {
      if (opts.templatePromptOverride) config.prompt = opts.templatePromptOverride;
      notes.push('replayed AS-RUN: §1 Directive = the template copy the pre-fix builders froze (TEMPLATE-SENT-TWICE)');
    }
  } else if (opts.dropTemplateDirective) notes.push(`dropTemplateDirective: no-op on a${provenance === 'own-prompt' ? 'n own-prompt' : ' post-fix'} node`);

  // ── engine lines 588-611: tool names + enhancedConfig (data only; the builder reads mcpTools/workflow/successMetrics) ──
  const mcpConfig = (task.mcpContext as Record<string, any>) || {};
  const mcpToolNames = deriveMcpToolNames(mcpConfig.tools, config.mcpTools);
  const enhancedConfig = {
    ...config, mcpTools: mcpToolNames,
    workflow: mcpConfig.workflow?.phases || config.workflow || {},
    successMetrics: mcpConfig.successMetrics || config.successMetrics || [],
  };
  const resolvedTemplate = {
    id: template.id, name: template.name, defaultRole: template.defaultRole, promptTemplate,
    capabilities: template.capabilities, constraints: template.constraints, metadata: template.metadata,
    templateType: template.templateType, outputSchema: template.outputSchema,
  };
  const enhancedContext = { ...(b.exec.context ?? {}), agentTemplate: resolvedTemplate };
  // ── Config sources read rule (2026-11-25): the SHIPPING gate, from the snapshot; as-run unless forced (see RebuildOptions). ON ⇒
  //    the rule is inserted beside the brief's `## Config sources` block in the description BOTH builders render (§3 + HEAD) ──
  const ruleGate = labLeafConfigSourcesReadRule(snap.leg, { type: task.type, stage_id: b.task.stage_id ?? null }, resolveAgentRole(config.agentRole, template.defaultRole, task.agentRole));
  const ruleSource = opts.configSourcesReadRule ?? 'as-run';
  if (ruleSource !== 'as-run' && ruleSource !== 'force-on' && ruleSource !== 'force-on-unlisted') throw new Error(`${which}: configSourcesReadRule must be 'as-run', 'force-on' or 'force-on-unlisted', got ${JSON.stringify(ruleSource)}`);
  const ruleStored = parsedResult(b)?.protocolInjection?.configSourcesReadRule === true;
  let ruleOn: boolean;
  let pastAllowList: (ConfigSourcesReadRuleDecision & { unlistedProtocol: string }) | undefined;
  if (ruleSource === 'force-on-unlisted') {
    // MEASUREMENT ONLY (widening controls): exactly one shipping refusal is set aside — the allow-list — and nothing else.
    if (ruleGate.on) throw new Error(`${which} ${b.exec.id}: configSourcesReadRule 'force-on-unlisted' refused — the shipping gate already answers ON for this node; use 'force-on'`);
    const past = labLeafConfigSourcesReadRulePastAllowList(snap.leg, { type: task.type, stage_id: b.task.stage_id ?? null }, resolveAgentRole(config.agentRole, template.defaultRole, task.agentRole));
    if (!past.applies) throw new Error(`${which} ${b.exec.id}: configSourcesReadRule 'force-on-unlisted' refused — the shipping gate answers OFF for a reason other than the allow-list (${ruleGate.reason}${ruleGate.sourcesState ? `, declaration ${ruleGate.sourcesState}` : ''}); only protocol-not-on-allow-list may be set aside`);
    if (!past.decision.on) throw new Error(`${which} ${b.exec.id}: configSourcesReadRule 'force-on-unlisted' refused — with the allow-list set aside the shipping gate still answers OFF (${past.decision.reason}${past.decision.sourcesState ? `, declaration ${past.decision.sourcesState}` : ''})`);
    if (ruleStored) throw new Error(`${which} ${b.exec.id}: configSourcesReadRule 'force-on-unlisted' refused — the stored execution of an unlisted protocol carries the rule (production could not have rendered it)`);
    ruleOn = true;
    pastAllowList = { ...past.decision, unlistedProtocol: past.unlistedProtocol! };
    notes.push(`configSourcesReadRule FORCED ON PAST THE ALLOW-LIST — MEASUREMENT ONLY: the shipping gate answers protocol-not-on-allow-list for ${past.unlistedProtocol}; with that one refusal set aside every other condition answers ON (declaration ${past.decision.sourcesState}); production renders NO rule for this protocol. The rule is inserted into the brief as production would if the protocol were listed`);
  } else if (ruleSource === 'force-on') {
    if (!ruleGate.on) throw new Error(`${which} ${b.exec.id}: configSourcesReadRule 'force-on' refused — the shipping gate answers OFF for this node (${ruleGate.reason}${ruleGate.sourcesState ? `, declaration ${ruleGate.sourcesState}` : ''}); the rule renders only for a declared observability Harvester`);
    ruleOn = true;
    notes.push(ruleStored ? 'configSourcesReadRule force-on: the stored execution already ran with the rule (a no-op)' : 'configSourcesReadRule FORCED ON: the stored execution ran without the rule; it is inserted into the brief as production now would');
  } else {
    ruleOn = ruleStored;
    if (ruleGate.on && !ruleStored) notes.push('configSourcesReadRule: the gate answers ON, the stored execution ran without the rule — replayed as run (off); force with configSourcesReadRule: \'force-on\'');
  }
  // BRIEF-RULES (2026-12-12): the engine renders withBriefRulesTask(briefTaskFor(task, readRule), snapshot) into BOTH builders.
  const br = labBriefRules(`${which} ${b.exec.id}`, b.task as Record<string, any>, (snap.leg ?? null) as Record<string, any> | null, parsedResult(b)?.protocolInjection ?? null, opts.briefRules, opts.expDir ?? null);
  if (br.note) notes.push(br.note);
  // SYSTEM-ONLY (L-BRR parse bench): the user copy keeps today's brief; the block renders in the system HEAD copy only — as the engine.
  const briefTask = briefTaskFor(task, { on: ruleOn });
  const systemBriefTask = withBriefRulesTask(briefTask, br.raw);
  const ruleAnchor = ruleOn ? insertConfigSourcesReadRule(task.description).anchor : null;
  if (ruleAnchor) notes.push(`configSourcesReadRule inserted ${ruleAnchor === 'after-block' ? 'after the brief\'s ## Config sources block' : 'after the description (the brief carries no ## Config sources heading line)'}`);
  const user = buildAgentPromptBody(briefTask, enhancedConfig, enhancedContext, undefined, opts.sourceDataNonce);

  // ── buildSystemPrompt (engine :1046-1085) ──
  const role = resolveAgentRole(config.agentRole, template.defaultRole, task.agentRole);
  let base = resolvePromptPlaceholders(promptTemplate, role, buildContextSummary(systemBriefTask as any));
  if (mcpToolNames.includes('services')) {
    base += await buildHubToolGuidance(mcpToolNames, { mCPTool: { findMany: async () => snap.mcpTools } }, { warn: () => {} });
    notes.push(`hub guidance built from the CURRENT ACTIVE mcp_tools rows (${snap.mcpTools.length}), not the rows at run time`);
  }
  const rows = new Map<string, { name: string; description: string | null; promptText: string; version: string | null; status: string }>();
  if (protocol) rows.set(protocol.name, { name: protocol.name, description: null, promptText: protocol.text, version: protocol.version, status: 'ACTIVE' });
  const db = {
    agentPromptLibrary: {
      findFirst: async (args: any) => {
        const r = rows.get(args?.where?.name);
        if (!r) return null;
        if (args?.where?.status && args.where.status !== r.status) return null;
        return r;
      },
      findMany: async () => { throw new Error('lab: protocol modes all/composed are not supported for leaf replays (no leaf runs them)'); },
    },
  };
  const warns: string[] = [];
  const { blocks, fact } = await buildSystemPromptInjectionBlocks(base, {
    harnessContext: null, // non-PIPELINE leaf: the engine resolves a harness context only for PIPELINE tasks
    template: { id: template.id, name: template.name },
    templateMetadata: (template.metadata as Record<string, unknown>) ?? null,
    constraints: template.constraints ?? null,
    taskProtocol: resolveTaskProtocol({ title: task.title, metadata: task.metadata }),
    configSourcesReadRule: ruleOn,
    ...(br.fact ? { briefRules: br.fact } : {}),
  }, db, { info: () => {}, warn: (o, m) => warns.push(`${m} ${JSON.stringify(o)}`) });
  for (const w of warns) notes.push(`injection warn: ${w}`);
  const system = blocks.map((x) => x.text).join('');

  const tools = toolDefs(mcpToolNames);
  const tm = ((template.metadata as any)?.modelParameters) || {};
  const rawTurns = Number(tm.maxToolTurns);
  const maxToolTurns = Math.min(Number.isFinite(rawTurns) && rawTurns > 0 ? rawTurns : RUNTIME_LIMITS.DEFAULT_TOOL_TURNS, RUNTIME_LIMITS.MAX_TOOL_TURNS);
  if (status !== b.task.status) notes.push(`task status rendered as ${status} (row now reads ${b.task.status})`);

  return {
    role, model: config.model ?? b.exec.modelUsed, system, systemBlocks: blocks, user, tools, toolNames: tools.map((t) => t.name), fact,
    maxTokens: config.maxTokens, temperature: config.temperature, llmConfigSource: { ...(b.exec.config ?? {}) }, maxToolTurns, inputContextSource,
    hashes: { system: sha256(system), user: sha256(user), tools: sha256(JSON.stringify(tools)), protocol: protocol ? sha256(protocol.text) : null },
    notes,
    briefRules: { fact: br.fact, source: br.source, rendered: br.rendered, rootSha256: br.rootSha256, note: br.note },
    configSourcesReadRule: { gate: ruleGate, rendered: ruleOn, source: ruleSource, anchor: ruleAnchor, ...(pastAllowList ? { pastAllowList } : {}) },
  };
}

/** The persisted result.json, parsed (null when absent or unparseable). */
export function parsedResult(b: ExecBlock | null): Record<string, any> | null {
  if (!b?.resultJson) return null;
  try { return JSON.parse(b.resultJson); } catch { return null; }
}

export interface FidelityCheck { name: string; ok: boolean | null; detail: string }

/**
 * Compare a rebuild against what the execution actually ran with, wherever that is recoverable.
 * `ok: null` = not checkable on this execution (stated, never folded into a pass).
 */
export function fidelityChecks(snap: Snapshot, which: 'author' | 'reviewer', r: RebuiltPrompt): FidelityCheck[] {
  const b = which === 'author' ? snap.author : snap.reviewer!;
  const res = parsedResult(b);
  const pi = res?.protocolInjection ?? null;
  const out: FidelityCheck[] = [];
  if (!pi) out.push({ name: 'protocolInjection', ok: null, detail: 'no persisted protocolInjection fact' });
  else {
    const same = (k: string, a: unknown, z: unknown) => out.push({ name: `protocolInjection.${k}`, ok: JSON.stringify(a) === JSON.stringify(z), detail: `persisted ${JSON.stringify(a)} · rebuilt ${JSON.stringify(z)}` });
    same('mode', pi.mode, r.fact.mode);
    same('delta', pi.delta, r.fact.delta);
    same('protocolNames', pi.protocolNames, r.fact.protocolNames);
    same('stampSource', pi.stampSource, r.fact.stampSource);
    same('preambleChars', pi.preambleChars, r.fact.preambleChars);
    // Config sources read rule: what the stored execution ran with against the shipping gate's answer today. A stored execution
    // WITHOUT the rule where the gate answers ON is not checkable (it ran before 2026-11-25, or its gate answered off then);
    // one WITH the rule where the gate answers OFF is a failure.
    const storedRule = pi.configSourcesReadRule === true;
    const gateOn = r.configSourcesReadRule.gate.on;
    out.push({ name: 'protocolInjection.configSourcesReadRule', ok: storedRule === gateOn ? true : storedRule ? false : null,
      detail: `persisted ${storedRule} · gate ${gateOn} (${r.configSourcesReadRule.gate.reason}) · rendered ${r.configSourcesReadRule.rendered}${r.configSourcesReadRule.source === 'force-on' ? ' (forced)' : r.configSourcesReadRule.source === 'force-on-unlisted' ? ' (FORCED PAST THE ALLOW-LIST, measurement only)' : ''}` });
  }
  out.push({ name: 'agentRole', ok: res?.agentRole ? res.agentRole === r.role : null, detail: `persisted ${res?.agentRole ?? '—'} · rebuilt ${r.role}` });
  out.push({ name: 'toolNames', ok: Array.isArray(res?.mcpToolsProvided) ? JSON.stringify(res!.mcpToolsProvided) === JSON.stringify(r.toolNames) : null,
    detail: `persisted ${JSON.stringify(res?.mcpToolsProvided ?? null)} · rebuilt ${JSON.stringify(r.toolNames)}` });
  out.push({ name: 'model', ok: b.exec.modelUsed ? b.exec.modelUsed === r.model : null, detail: `served ${b.exec.modelUsed ?? '—'} · configured ${r.model}` });
  const cfg = b.exec.config ?? {};
  const tpl = b.template?.promptTemplate ?? null;
  const prov = directiveProvenance(b);
  out.push({ name: 'template.unchangedSinceRun', ok: prov === 'template-fallback' && tpl ? cfg.prompt === tpl : null,
    detail: prov === 'template-fallback'
      ? (cfg.prompt === tpl ? 'frozen config.prompt == current template row' : 'template row CHANGED since the run — the frozen config.prompt is used (historical), constraints/outputSchema/metadata come from the CURRENT row')
      : `${prov} node: the run froze no template copy — the CURRENT template row is the system base (not checkable)` });
  const ic = JSON.stringify(cfg.inputContext ?? null);
  out.push({ name: 'inputContext.taskRowUnchanged', ok: cfg.inputContext !== undefined ? ic === JSON.stringify(b.task.inputContext ?? null) : null,
    detail: cfg.inputContext !== undefined ? (ic === JSON.stringify(b.task.inputContext ?? null) ? 'frozen config.inputContext == current task.inputContext' : 'task.inputContext rewritten since (a later run) — the frozen copy is used') : 'no frozen inputContext' });
  const tl = res?.toolLoop ?? {};
  const singleCall = tl.totalTurns === 0 && !tl.truncationRetryUsed && !tl.correctionTurnUsed && !tl.diagnosticRetryUsed && !(tl.formCheck?.correction?.attempted);
  const persistedIn = (b.exec.inputTokens ?? 0) + (b.exec.cacheCreationTokens ?? 0) + (b.exec.cacheReadTokens ?? 0);
  out.push({ name: 'tokens.firstCallInput', ok: null,
    detail: singleCall ? `persisted single-call input = ${persistedIn} tokens — compared EXACTLY against the replay's first call on a --spend run`
      : `not a single-call execution (turns ${tl.totalTurns ?? '?'}); persisted total input ${persistedIn} spans several calls — no exact token check` });
  return out;
}

/** Whether the persisted execution was ONE LLM call (so its token total is the first call's input, exactly). */
export function persistedSingleCallInput(b: ExecBlock): number | null {
  const tl = parsedResult(b)?.toolLoop ?? {};
  const single = tl.totalTurns === 0 && !tl.truncationRetryUsed && !tl.correctionTurnUsed && !tl.diagnosticRetryUsed && !(tl.formCheck?.correction?.attempted);
  return single ? (b.exec.inputTokens ?? 0) + (b.exec.cacheCreationTokens ?? 0) + (b.exec.cacheReadTokens ?? 0) : null;
}

/**
 * PROGRAM-REPORT-FIDELITY (DESIGN-model-evaluation.md §1.2): the checks a PRODUCER rebuild adds to `fidelityChecks`. Kept apart so no
 * existing node's fidelity output moves. `systemBaseUsed` is the template text the rebuild resolved its system base from.
 *   template.systemPromptFrozen — the base equals the frozen `config.systemPrompt` (on a candidate arm: null, by design);
 *   chain.s6                    — the §6 segment of the rebuilt user prompt is exactly `renderPipelineContextSection(config.inputContext)`,
 *                                 and its entry count / chars agree with the stored `result.json.chainedContext`;
 *   relations.unchangedSinceRun — the POV / phase / stage / team rows §5 renders from were last updated before the run (R-REL).
 */
export function producerFidelityChecks(snap: Snapshot, r: RebuiltPrompt, systemBaseUsed: string, candidate: boolean): FidelityCheck[] {
  const b = snap.author;
  const cfg = b.exec.config ?? {};
  const out: FidelityCheck[] = [];
  out.push({ name: 'template.systemPromptFrozen', ok: candidate ? null : systemBaseUsed === cfg.systemPrompt,
    detail: candidate ? 'candidate arm: the system base is the candidate row (not the frozen copy, by design)' : (systemBaseUsed === cfg.systemPrompt ? 'system base == frozen config.systemPrompt' : 'system base ≠ frozen config.systemPrompt') });
  const { renderPipelineContextSection } = require('../../lib/agents/harness/render-pipeline-context') as typeof import('../../lib/agents/harness/render-pipeline-context');
  // L-SYN-W1 (2026-12-09): render §6 as the shipping builder does (build-agent-prompt-body.ts), with the template's bound protocol — a
  // protocol that mandates no marker block (artifact-synthesis) drops the machine-parsed line. A producer binds none ⇒ unchanged.
  const { namedProtocolOfTemplate } = require('../../lib/agents/harness/protocol-marker-mandates') as typeof import('../../lib/agents/harness/protocol-marker-mandates');
  const s6 = renderPipelineContextSection(cfg.inputContext, { boundProtocol: namedProtocolOfTemplate(b.template) }).join('\n');
  const res = parsedResult(b);
  const cc = res?.chainedContext ?? null;
  const entries = Array.isArray(cfg.inputContext?.chainedFrom) ? cfg.inputContext.chainedFrom.length : 0;
  const ccEntries: number | null = cc && typeof cc.predecessors === 'number' ? cc.predecessors + (cc.inheritedPredecessors ?? 0) : null;
  out.push({ name: 'chain.s6', ok: s6.length > 0 && r.user.includes(s6) && (ccEntries === null || ccEntries === entries),
    detail: `§6 ${s6.length} chars, ${entries} chained entr${entries === 1 ? 'y' : 'ies'} ${r.user.includes(s6) ? 'in' : 'NOT in'} the rebuilt user prompt · stored chainedContext ${cc ? JSON.stringify(cc).slice(0, 160) : '—'}` });
  const start = Date.parse(/[zZ]$/.test(String(b.exec.startTime)) ? String(b.exec.startTime) : `${b.exec.startTime}Z`);
  const later = (['pov', 'phase', 'stage', 'team'] as const).filter((k) => {
    const u = (b as any)[k]?.updatedAt ?? (b as any)[k]?.updated_at;
    if (!u) return false;
    const t = Date.parse(/[zZ]$/.test(String(u)) ? String(u) : `${u}Z`);
    return Number.isFinite(t) && Number.isFinite(start) && t > start;
  });
  out.push({ name: 'relations.unchangedSinceRun', ok: later.length === 0, detail: later.length ? `R-REL: ${later.join(', ')} updated after the run — §5 renders from the CURRENT row` : 'POV / phase / stage / team rows unchanged since the run' });
  return out;
}
