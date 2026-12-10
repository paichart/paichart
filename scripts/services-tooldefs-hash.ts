/**
 * Print sha256(JSON.stringify(toolDefs(['services']))) — the bytes every agent holding `services` reads as its tool definition,
 * built the engine's way (scripts/leg-replay-lab/rebuild.ts toolDefs). Used by the hub compute step (HUB-COMPUTE-SERVICE) to prove
 * a deploy is byte-neutral, or to measure exactly which bytes a narrow series cut moves.
 *
 *   npx ts-node -r tsconfig-paths/register scripts/services-tooldefs-hash.ts [--dump <file>]
 */
import { createHash } from 'crypto';
import { writeFileSync } from 'fs';
import { toolDefs } from './leg-replay-lab/rebuild';

const defs = toolDefs(['services']);
const s = JSON.stringify(defs);
// External clients' tools/list (mcp-server-v5.js convertZodToJsonSchema options) — a second reader of the same schema.
const { zodToJsonSchema } = require('zod-to-json-schema');
const { CONSOLIDATED_SCHEMAS } = require('../lib/mcp/server/config/tool-schemas');
const ext = JSON.stringify(zodToJsonSchema(CONSOLIDATED_SCHEMAS.services.inputSchema, {
  target: 'jsonSchema7', definitions: true, errorMessages: true, removeAdditionalStrategy: 'strict',
}));
const dumpAt = process.argv.indexOf('--dump');
if (dumpAt > 0 && process.argv[dumpAt + 1]) writeFileSync(process.argv[dumpAt + 1], JSON.stringify(defs, null, 2));
const sha = (x: string) => createHash('sha256').update(x).digest('hex');
console.log(JSON.stringify({ sha256: sha(s), chars: s.length, externalSha256: sha(ext), externalChars: ext.length, aggregateEnv: process.env.HUB_AGGREGATE_ENABLED ?? null }));
