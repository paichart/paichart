#!/usr/bin/env ts-node
/**
 * test-pov-editor-save-payload — EDITOR-SAVE-413 (2026-12-27). Adding a phase to a POV with large pipeline tasks failed with 413,
 * because the editor sent every task twice. Pins:
 *   S1 the full payload of such a POV is over the body cap, and the trimmed one is far under it; S2 the new phase and every stage
 *   survive the trim; S3 an edited task is sent, whole; S4 a new task (temporary id) is sent; S5 no baseline ⇒ every task is sent;
 *   S6 the trimmed payload passes the server schema; S7 stage/phase description limits match MCP;
 *   S8 the provider trims the request, never takes its own optimistic payload as the baseline; S9 order inputs accept 1500.
 */
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://stub:stub@localhost:5432/stub';
import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeApiData, denormalizeStateForApi } from '../components/poveditor/pov/context/utils/normalizer';
import { unchangedTaskIds, trimSavePayload } from '../components/poveditor/pov/context/utils/savePayload';
import { UpdatePOVSchemaComprehensive } from '../lib/validation/pov';
import { JSON_BODY_MAX_BYTES } from '../lib/utils/read-json-body';

(global as any).localStorage = { getItem: () => null };
let passed = 0; let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`✅ ${name}`); } catch (e: any) { failed++; console.log(`❌ ${name}\n   ${e?.message || e}`); }
}
function ok(c: unknown, m: string) { if (!c) throw new Error(m); }
const cuid = (p: string, n: number) => `c${p}${String(n).padStart(24 - p.length, '0')}`;
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v), 'utf8');

const POV = cuid('pov', 1); const PHASE = cuid('phase', 1); const STAGE = cuid('stage', 1);
const server = {
  id: POV, title: 'P', description: 'd', status: 'IN_PROGRESS', priority: 'HIGH', metadata: {},
  phases: [{
    id: PHASE, name: 'One', description: 'd', type: 'EXECUTION', order: 1000,
    stages: [{
      id: STAGE, name: 'S', description: 'd', status: 'PENDING', order: 1000,
      tasks: Array.from({ length: 23 }, (_, i) => ({
        id: cuid('task', i), title: `T${i}`, description: 'd', status: 'OPEN', type: 'ACTION', priority: 'HIGH', order: i,
        inputContext: { source: 'x'.repeat(50_000) }, metadata: { modelParameters: { temperature: 0.2 } },
      })),
    }],
  }],
};
const saved = normalizeApiData(server);
function edited() {
  const n: any = JSON.parse(JSON.stringify(saved));
  n.entities.phases['temp-1'] = { id: 'temp-1', name: 'Between', description: 'new', type: 'EXECUTION', order: 1500 };
  n.relationships.phaseOrder.push('temp-1');
  return { ...n, ui: { mode: 'project' } } as any;
}
const save = (state: any, baseline: any = saved.entities!.tasks) => {
  const full = denormalizeStateForApi(state);
  return { full, wire: trimSavePayload(full, unchangedTaskIds(state.entities.tasks, baseline)) };
};

test('S1 full payload over the cap, trimmed payload far under it', () => {
  const { full, wire } = save(edited());
  ok(bytes(full) > JSON_BODY_MAX_BYTES, `fixture too small: ${bytes(full)}`);
  ok(bytes(wire) < 10_000, `trimmed is ${bytes(wire)}`);
});
test('S2 new phase and all stages survive', () => {
  const { wire } = save(edited());
  ok(wire.phases.length === 2 && wire.phases[1].order === 1500 && !wire.phases[1].id, JSON.stringify(wire.phases));
  ok(wire.phases.every((p: any) => !('stages' in p) && !('tasks' in p)), 'nested copies remain');
  ok(wire.stages.length === 1 && wire.tasks.length === 0, `${wire.stages.length} stages, ${wire.tasks.length} tasks`);
});
test('S3 an edited task is sent whole', () => {
  const s = edited(); s.entities.tasks[cuid('task', 3)].title = 'changed';
  const { wire } = save(s);
  ok(wire.tasks.length === 1 && wire.tasks[0].title === 'changed' && wire.tasks[0].inputContext.source.length === 50_000, 'edited task missing or partial');
});
test('S4 a new task is sent', () => {
  const s = edited(); s.entities.tasks['temp-9'] = { id: 'temp-9', title: 'New', phaseId: PHASE, stageId: STAGE };
  const { wire } = save(s);
  ok(wire.tasks.length === 1 && wire.tasks[0].title === 'New', 'new task dropped');
});
test('S5 no baseline ⇒ every task is sent', () => ok(save(edited(), null).wire.tasks.length === 23, 'tasks dropped without a baseline'));
test('S6 trimmed payload passes the server schema', () => {
  const s = edited(); s.entities.tasks[cuid('task', 3)].title = 'changed';
  const { wire } = save(s);
  const r = UpdatePOVSchemaComprehensive.safeParse({ phases: wire.phases, stages: wire.stages, tasks: wire.tasks });
  ok(r.success, JSON.stringify((r as any).error?.issues));
});
test('S7 description limits match MCP (stage 5000, phase 2000)', () => {
  const run = (stage: number, phase: number) => UpdatePOVSchemaComprehensive.safeParse({
    stages: [{ id: STAGE, name: 'S', description: 'a'.repeat(stage), status: 'PENDING', order: 1 }],
    phases: [{ id: PHASE, name: 'P', description: 'a'.repeat(phase), type: 'EXECUTION', order: 1 }],
  }).success;
  ok(run(5000, 2000), 'MCP-sized descriptions refused'); ok(!run(5001, 2000) && !run(5000, 2001), 'limit missing');
});
test('S8 provider trims the request and keeps a server-only baseline', () => {
  const src = readFileSync(join(__dirname, '../components/poveditor/pov/context/PovEditorProvider.tsx'), 'utf8');
  ok(src.includes('trimSavePayload(data, unchanged)'), 'request not trimmed');
  ok(/if \(!\(povData as any\)\.replaceTeamMembers\) \{\s*savedTasksRef\.current =/.test(src), 'baseline not guarded');
  ok((save(edited()).full as any).replaceTeamMembers === true, 'payload no longer carries the marker the guard reads');
});
test('S9 phase and stage order inputs accept values between thousands', () => {
  const src = readFileSync(join(__dirname, '../components/poveditor/pov/sections/PhasesSection.tsx'), 'utf8');
  ok(!src.includes('step="1000"') && (src.match(/step="1"/g) || []).length === 2, 'order step');
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
