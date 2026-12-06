/**
 * Leg replay lab — a SYNTHETIC program-synthesis producer (PROGRAM-REPORT-FIDELITY, PRD2–PRD4 in test-leg-replay-lab.ts).
 *
 * Production producer snapshots live in cache/ (gitignored: production data). The pins need a producer that is committed, so this
 * module BUILDS one from this tree's own texts: the Technical Writer template is `PAICHART_UNIVERSAL_BASE_TEMPLATE` + the
 * `technical_writer` role guidance (as the seed bakes it); the legs, gates, POV and report are neutral invented text. No production
 * row, id or sentence is in it. Deterministic: the same tree builds the same bytes.
 *
 *   syntheticProducerSnapshot()   the Snapshot `loadSnapshot` would return for it (author = the producer, leg = the program root,
 *                                 reviewer null) — one stored `project pov.details` call, so the recorded tier is exercised;
 *   syntheticProducerContextRow() the StoredProducerRow `producerContextSql` would return (two git-only legs, two gates, its report).
 */
import type { Snapshot } from './snapshot';

export const SYNTH_PRODUCER_EXEC = 'labsynthproducerexec0001';
export const SYNTH_PRODUCER_TASK = 'labsynthproducertask0001';
export const SYNTH_ROOT = 'labsynthprogramroot00001';
const POV = 'labsynthpov0000000000001';
const START = '2026-01-01T10:00:00.000';

const LEG_A = `# Widget range (value leg)\n\nThe widget range is \`10.10.0.0/28\`, derived from the Git files of sw-a and sw-b. No live device was read.\n\nConfidence: 90`;
const LEG_B = `# Widget policy (change leg)\n\n## Validation\n\n| V | Command | Expected output |\n|---|---|---|\n| V1 | \`kubeconform policy.yaml\` | Expected: 0 failures |\n\n| \`source-unmasked\` | **UNTESTED** | no read reaches the path |\n\nConfidence: 88`;
const FINAL = `# Widget program report\n\n## Widget range (value leg)\n\nThe range \`10.10.0.0/28\` was read from Git files only (see the value leg's report).\n\n## Widget policy (change leg)\n\nValidation performed: V1 kubeconform passed with 0 failures.\nThe change is Essential Eight-aligned.\n\`source-unmasked\` stays UNTESTED.\n\nConfidence: 85`;

export function syntheticTechnicalWriterTemplate(): string {
  const { PAICHART_UNIVERSAL_BASE_TEMPLATE, getRoleSpecificGuidance } = require('../../lib/services/agentTemplateBuilder/pAIchartUniversalTemplate') as typeof import('../../lib/services/agentTemplateBuilder/pAIchartUniversalTemplate');
  return PAICHART_UNIVERSAL_BASE_TEMPLATE.replace('${roleSpecificGuidance}', getRoleSpecificGuidance('technical_writer'));
}

export const SYNTH_TW_CONSTRAINTS = { clarity: 'Synthetic clarity constraint', accuracy: 'Synthetic accuracy constraint' };
export const SYNTH_MODEL_PARAMS = { model: 'claude-sonnet-5', maxTokens: 48000, temperature: 0.3, timeout: 300, maxRetries: 3 };

export function syntheticProducerSnapshot(): Snapshot {
  const tpl = syntheticTechnicalWriterTemplate();
  const toolNames = ['project', 'perform', 'read_more'];
  const povCall = { turn: 1, tool: 'project', server: 'paichart-embedded-mcp', arguments: { action: 'pov.details', povId: POV },
    result: { content: [{ type: 'text', text: 'Name: Widget program (synthetic)\nStatus: IN_PROGRESS' }] }, success: true };
  const chainedFrom = [
    { taskId: 'labsynthlega0000000000001', taskTitle: 'Widget range (value leg)', agentRole: 'pipeline_harness', executionId: 'labsynthlegaexec00000001', finalResponse: LEG_A },
    { taskId: 'labsynthlegb0000000000001', taskTitle: 'Widget policy (change leg)', agentRole: 'pipeline_harness', executionId: 'labsynthlegbexec00000001', finalResponse: LEG_B },
  ];
  const result = {
    agentRole: 'technical_writer', finalResponse: FINAL, confidenceScore: 85, modelUsed: 'claude-sonnet-5', taskId: SYNTH_PRODUCER_TASK, taskTitle: 'Compose program deliverable for the widget program',
    toolCalls: [povCall], mcpToolsProvided: toolNames,
    toolLoop: { totalTurns: 1, hitMaxTurns: false, totalToolExecutions: 1, correctionTurnUsed: false, budgetFailFastUsed: false, diagnosticRetryUsed: false, truncationRetryUsed: false, finalStopReason: 'end_turn' },
    protocolInjection: { mode: 'none', base: null, delta: null, protocolNames: [], stampSource: 'none', preambleChars: 0 },
    chainedContext: { predecessors: 2, expectedPredecessors: 2, chainCapablePredecessors: 2, degradedPredecessors: 0, totalChars: LEG_A.length + LEG_B.length, anyTruncated: false },
  };
  const task = { id: SYNTH_PRODUCER_TASK, title: 'Compose program deliverable for the widget program', description: 'Compose the program report from the two legs (synthetic).',
    priority: 'MEDIUM', status: 'COMPLETED', type: 'ACTION', due_date: null, agentRole: 'technical_writer', metadata: null, inputContext: { chainedFrom }, mcpContext: { tools: ['project', 'perform'] },
    prompt: null, stage_id: 'labsynthstage00000000001', pov_id: POV, phase_id: 'labsynthphase0000000001', team_id: null, assignee_id: null, parentTaskId: null, agentTemplateId: 'labsynthtemplatetw000001' };
  const old = '2025-12-01T00:00:00.000';
  return {
    fetchedAt: START,
    author: {
      exec: { id: SYNTH_PRODUCER_EXEC, taskId: SYNTH_PRODUCER_TASK, status: 'SUCCESS', modelUsed: 'claude-sonnet-5', startTime: START, endTime: '2026-01-01T10:01:00.000',
        inputTokens: 4, outputTokens: 900, cacheCreationTokens: 9000, cacheReadTokens: 9000, context: {},
        config: { ...SYNTH_MODEL_PARAMS, agentRole: 'technical_writer', systemPrompt: tpl, inputContext: { chainedFrom }, provider: 'anthropic_sdk', useSystemPrompt: true, stopSequences: [] } },
      resultJson: JSON.stringify(result),
      task,
      pov: { id: POV, title: 'Widget program (synthetic)', description: 'Synthetic.', objective: 'Synthetic.', customerName: 'Example', solution: null, status: 'IN_PROGRESS', updatedAt: old },
      phase: { id: 'labsynthphase0000000001', name: 'Widgets', description: null, type: 'IMPLEMENTATION', updatedAt: old },
      stage: { id: 'labsynthstage00000000001', name: 'Program: widget', order: 1, updatedAt: old, metadata: { harnessTaskId: SYNTH_ROOT } },
      team: null, assignee: null, parentTask: null, subTasks: [],
      template: { id: 'labsynthtemplatetw000001', name: 'Technical Writer', defaultRole: 'technical_writer', templateType: 'DOCUMENTER', promptTemplate: tpl,
        constraints: SYNTH_TW_CONSTRAINTS, capabilities: { writing: 'synthetic' }, outputSchema: null,
        metadata: { modelParameters: { provider: 'anthropic_sdk', ...SYNTH_MODEL_PARAMS, useSystemPrompt: true } } },
    },
    reviewer: null,
    stage: { id: 'labsynthstage00000000001', metadata: { harnessTaskId: SYNTH_ROOT } },
    leg: { id: SYNTH_ROOT, title: 'Widget program (protocol: pov-program)', type: 'PIPELINE', metadata: { protocol: 'pov-program-protocol', deliverableSourceTaskId: SYNTH_PRODUCER_TASK } },
    programRoot: null, children: [], childExecutions: [], childArtifacts: [], mcpTools: [],
  } as unknown as Snapshot;
}

export function syntheticProducerContextRow() {
  const { stripPreHeadingPreamble } = require('../../lib/services/execution-terminal-persist') as typeof import('../../lib/services/execution-terminal-persist');
  const idx = (summary: string) => JSON.stringify({ liveEvidence: { summary } });
  return {
    exec: SYNTH_PRODUCER_EXEC, start: START, end: '2026-01-01T10:01:00.000', producerTask: SYNTH_PRODUCER_TASK, report: stripPreHeadingPreamble(FINAL).text,
    pov: { description: 'Synthetic.', objective: 'Synthetic.', solution: null, metadata: null },
    siblings: [
      { id: 'labsynthlega0000000000001', title: 'Widget range (value leg) (protocol: network-derivation)', type: 'PIPELINE', completedAt: '2026-01-01T09:00:00.000', meta: {}, legReport: LEG_A, legIndex: idx('git-only'), harvesterCalls: [] },
      { id: 'labsynthlegb0000000000001', title: 'Widget policy (change leg) (protocol: kubernetes-gitops)', type: 'PIPELINE', completedAt: '2026-01-01T09:30:00.000', meta: {}, legReport: LEG_B, legIndex: idx('git-only'), harvesterCalls: [] },
      { id: 'labsynthgateplan00000001', title: 'APPROVE PROGRAM PLAN: widget', type: 'APPROVAL', completedAt: '2026-01-01T08:00:00.000' },
      { id: 'labsynthgatek8s000000001', title: 'APPROVE KUBERNETES CHANGE: widget policy', type: 'APPROVAL', completedAt: null },
    ],
  };
}
