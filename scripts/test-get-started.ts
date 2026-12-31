#!/usr/bin/env ts-node
/** npm run test:get-started: how each assistant connects, and that no sign-in puts a name or an email in an address (lib/get-started/guides.ts). No database. */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DOC_GROUPS, DOCS_BASE } from '../lib/support/docs';
import { claudeCodeRequest, codexSettings, KEY_NOTE, GET_HELPERS, HELPERS, isPublicHttps, isSet, OTHER_ASSISTANTS, questions, whyNot } from '../lib/get-started/guides';

let n = 0; const test = (name: string, f: () => void) => { f(); n++; console.log(`✅ ${name}`); }; const read = (f: string) => readFileSync(f, 'utf8');
const URL_ = 'https://hub.example.test/mcp';
try {
  test('Codex gets the address and the key as a header, and the page says the key is not for Claude Desktop', () => { assert.equal(codexSettings(URL_, 'KEY123'), `[mcp_servers.paichart]\nurl = "${URL_}"\nhttp_headers = { "X-API-Key" = "KEY123" }`); assert.match(KEY_NOTE, /Do not use it with Claude Desktop/); });
  const [claude, chatgpt, gemini] = OTHER_ASSISTANTS; const both = { github: true, microsoft: true };
  test('the other assistants, each with its maker\'s guide and no list of clicks', () => { assert.deepEqual(OTHER_ASSISTANTS.map((x) => x.name), ['Claude Desktop and claude.ai', 'ChatGPT', 'Gemini CLI']); for (const x of OTHER_ASSISTANTS) assert.match(x.guide, /^https:\/\/(support\.claude\.com|help\.openai\.com|geminicli\.com)\//); assert.equal(chatgpt.signIn, 'Microsoft'); for (const x of OTHER_ASSISTANTS) if (x.seen) assert.match(x.seen, /^On \d{1,2} [A-Z][a-z]+ 20\d\d the way was: /); });
  test('without sign-in set up, none of them is offered', () => { for (const x of OTHER_ASSISTANTS) assert.match(whyNot(x, URL_, { github: false, microsoft: false })!, /not set up/); assert.equal(whyNot(claude, URL_, { github: true, microsoft: false }), null); assert.match(whyNot(chatgpt, URL_, { github: true, microsoft: false })!, /Microsoft/); });
  test('with it, a private address still rules out the two that connect from the cloud', () => { const local = 'http://localhost:3000/mcp'; for (const x of [claude, chatgpt]) assert.match(whyNot(x, local, both)!, /private/); assert.equal(whyNot(gemini, local, both), null); for (const x of OTHER_ASSISTANTS) assert.equal(whyNot(x, URL_, both), null); });
  test('an example value is not a setting', () => { for (const no of [undefined, '', 'your-azure-app-client-id', 'your-org-github-app-client-id']) assert.equal(isSet(no), false); assert.equal(isSet('Iv23abc'), true); });
  test('the sentence for Claude Code has the address, the key, HTTP and "all my projects"', () => { const s = claudeCodeRequest(URL_, 'KEY123'); for (const w of [URL_, 'KEY123', 'HTTP transport', 'all my projects']) assert.ok(s.includes(w), w); });
  test('a cloud assistant is offered only for an address the internet can reach', () => { for (const ok of ['https://paichart.app/mcp', 'https://hub.example.com:443/mcp']) assert.ok(isPublicHttps(ok), ok); for (const no of ['http://192.168.1.5:3000/mcp', 'http://localhost:3000/mcp', 'https://hub.example.com:8443/mcp', 'https://10.0.0.4/mcp', 'https://hub.local/mcp', 'https://localhost/mcp', 'nonsense']) assert.ok(!isPublicHttps(no), no); });
  test('five questions, with or without a finished run to name', () => { for (const e of [null, 'Core Switch']) assert.equal(questions(e).length, 5); assert.ok(questions('Core Switch').some((q) => q.includes('Core Switch'))); });
  test('the two helper agents exist under the names we give, and the request fetches both', () => { for (const h of HELPERS) { assert.ok(existsSync(`.claude/agents/${h.name}.md`), h.name); assert.ok(GET_HELPERS.includes(`${h.name}.md`)); assert.ok(h.ask.includes(h.name)); } });
  test('no sign-in puts the person in the address; the old page only leads on', () => { for (const f of ['app/api/auth/oauth/callback/[provider]/route.ts', 'components/auth/LoginForm.tsx']) { const s = read(f); assert.ok(s.includes('/pov/list')); assert.ok(!/oauth\/success|\?user=|searchParams\.set\('user'/.test(s), f); } assert.match(read('app/auth/oauth/success/page.tsx'), /redirect\('\/pov\/list'\)/); });
  test('every guide on the Support page exists, once', () => { const all = DOC_GROUPS.flatMap((g) => g.docs); assert.equal(new Set(all.map((d) => d.href)).size, all.length); for (const d of all) { if (d.href.startsWith(DOCS_BASE)) assert.ok(existsSync(`docs/${d.href.slice(DOCS_BASE.length)}`), d.href); else assert.match(d.href, /^https:\/\/github\.com\/paichart\/paichart-configs\//); } });
  test('a key is never replaced without a warning', () => { const s = read('components/get-started/GetStarted.tsx'); assert.match(s, /hasKey \? setAsking\(true\) : create\(\)/); assert.match(s, /A new one replaces it/); });
  console.log(`\n✅ get started: ${n} passed`);
} catch (e) { console.error('❌', (e as Error).message); process.exit(1); }
