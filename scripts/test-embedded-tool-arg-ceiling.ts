/**
 * EMBEDDED-TOOL-ARG-CEILING (2026-12-16): the per-request argument estimate on the embedded (platform) tool path has its own
 * ceiling, MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS, so a report harness's task.create of a long child brief is not refused by a guess
 * (v4.16 canary 2: refused at 6,003 > 6,000). External tools keep MCP_WORKFLOW_MAX_TOKENS.
 *
 *   npx ts-node -r tsconfig-paths/register scripts/test-embedded-tool-arg-ceiling.ts
 */
import * as fs from 'fs';
import * as path from 'path';
import { MCPTokenDefaults } from '../lib/services/llm/types';
import { MCPService } from '../lib/services/mcp/mcpService';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { passed++; console.log(`  ✅ ${name}`); } else { failed++; console.log(`  ❌ ${name} ${detail}`); }
}

const svc = new MCPService() as unknown as { estimateToolTokenUsage(tool: string, args: Record<string, unknown>): number };
const estimate = (args: Record<string, unknown>) => svc.estimateToolTokenUsage('perform', args);

// A canary-2-shaped child brief: prose plus a code block with quotes and backslashes (escaped in JSON).
const codeLine = "  function safe(p, n) { return String(p).replace(/[^\\x20-\\x7e]/g, function (c) { return '\\\\u' + c; }); }\n";
function brief(chars: number): string {
  let s = 'OBJECTIVE: Gather all raw source data for an incident triage.\n\n```js\n';
  while (s.length < chars) s += codeLine;
  return s.slice(0, chars);
}
const taskCreate = (description: string) => ({ action: 'task.create', parameters: { povId: 'cmxql1gnr0005yxd4tg2cv388', title: 'Phase 0 — Acquire', type: 'ACTION', description } });

console.log('EMBEDDED-TOOL-ARG-CEILING');
check('ceiling is its own constant, above the shared 6,000',
  MCPTokenDefaults.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS === 16000 && MCPTokenDefaults.MCP_WORKFLOW_MAX_TOKENS === 6000);

const e24 = estimate(taskCreate(brief(24000)));
check('a 24,000-char code-bearing brief was over the old 6,000 and is under the new ceiling',
  e24 > MCPTokenDefaults.MCP_WORKFLOW_MAX_TOKENS && e24 < MCPTokenDefaults.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS, `estimate=${e24}`);

const plain50 = 'Plain prose sentence for a long task description. '.repeat(1000).slice(0, 50000);
const e50 = estimate(taskCreate(plain50));
check('a 50,000-char plain description (the field limit) is under the new ceiling', e50 < MCPTokenDefaults.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS, `estimate=${e50}`);

const e200 = estimate(taskCreate('x'.repeat(200000)));
check('a 200,000-char argument is still refused by the estimate', e200 > MCPTokenDefaults.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS, `estimate=${e200}`);

// Source pins: the embedded path uses the new ceiling exactly once; the external path keeps the shared one exactly once.
const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'services', 'mcp', 'mcpService.ts'), 'utf8');
const n = (re: RegExp) => (src.match(re) || []).length;
check('mcpService: maxPerRequest uses MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS once (embedded path)',
  n(/maxPerRequest:\s*MCPTokenDefaults\.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS/g) === 1);
check('mcpService: maxPerRequest uses MCP_WORKFLOW_MAX_TOKENS once (external path)',
  n(/maxPerRequest:\s*MCPTokenDefaults\.MCP_WORKFLOW_MAX_TOKENS/g) === 1);
const embIdx = src.indexOf('maxPerRequest: MCPTokenDefaults.MCP_EMBEDDED_TOOL_ARG_MAX_TOKENS');
const extIdx = src.indexOf('maxPerRequest: MCPTokenDefaults.MCP_WORKFLOW_MAX_TOKENS');
const embFn = src.lastIndexOf('callEmbeddedTool', embIdx);
const extFn = src.lastIndexOf('callExternalTool', extIdx);
check('the new ceiling sits in callEmbeddedTool, the shared one in callExternalTool',
  embFn > 0 && extFn > 0 && extFn > embIdx, `embFn=${embFn} embIdx=${embIdx} extFn=${extFn} extIdx=${extIdx}`);

console.log(`\nPassed: ${passed}  Failed: ${failed}`);
process.exit(failed ? 1 : 0);
