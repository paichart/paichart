/**
 * Render public/.well-known/mcp.json and public/llms.txt from lib/discovery/public-identity.ts.
 *
 *   npx ts-node -r tsconfig-paths/register scripts/render-discovery-files.ts           # write both files
 *   npx ts-node -r tsconfig-paths/register scripts/render-discovery-files.ts --check   # exit 1 if either differs
 *
 * `npm run test:discovery-files` is the --check form (in the battery). Edit the module, never the files.
 * Static files cannot read PUBLIC_BASE_URL, so they are rendered for the hosted origin; a self-host serves
 * the same text (as before this script existed).
 */
import * as fs from 'fs';
import * as path from 'path';
import { renderServerCard, renderLlmsTxt } from '../lib/discovery/public-identity';

const BASE = 'https://paichart.app';
const ROOT = path.join(__dirname, '..');
const files: Array<[string, string]> = [
  ['public/.well-known/mcp.json', JSON.stringify(renderServerCard(BASE), null, 2) + '\n'],
  ['public/llms.txt', renderLlmsTxt(BASE)],
];

const check = process.argv.includes('--check');
let bad = 0;
for (const [rel, want] of files) {
  const p = path.join(ROOT, rel);
  const have = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  if (check) {
    if (have === want) console.log(`✅ ${rel} matches lib/discovery/public-identity.ts`);
    else { bad++; console.log(`❌ ${rel} differs from lib/discovery/public-identity.ts — run scripts/render-discovery-files.ts (do not hand-edit)`); }
  } else if (have !== want) {
    fs.writeFileSync(p, want);
    console.log(`wrote ${rel}`);
  } else console.log(`unchanged ${rel}`);
}

// The other two surfaces must take their wording from the module, not carry their own.
if (check) {
  const route = fs.readFileSync(path.join(ROOT, 'app/api/mcp/discover/route.ts'), 'utf8');
  const hub = fs.readFileSync(path.join(ROOT, 'lib/mcp/server/resources/hub-resources.js'), 'utf8');
  const pins: Array<[string, boolean]> = [
    ['discover route imports the public identity module', /from '@\/lib\/discovery\/public-identity'/.test(route)],
    ['discover route uses DESCRIPTION', /description:\s*DESCRIPTION/.test(route)],
    ['discover route carries no externalOAuth / trustLevels claims', !/externalOAuth|trustLevels/.test(route)],
    ['hub-resources links come from the module', /require\('\.\.\/\.\.\/\.\.\/discovery\/public-identity'\)/.test(hub)],
    ['no surface links an A2A agent card', ![route, hub].some((s) => /agent-card/.test(s))],
  ];
  for (const [name, ok] of pins) { if (!ok) bad++; console.log(`${ok ? '✅' : '❌'} ${name}`); }
}
if (bad) process.exit(1);
