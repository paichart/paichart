/**
 * test-held-edit-display — the GUI's display-only wrapping of bare Held File Edits blocks (lib/utils/held-edit-display.ts).
 * Pins: (1) its markers are the parser's exported constants; (2) the platform parser reads the SAME blocks from the wrapped
 * text as from the original (display never changes meaning); (3) fenced, unclosed and marker-free text is left untouched;
 * (4) a block holding backticks gets a longer fence.
 */
import { fenceBareHeldEditBlocks, DISPLAY_OPEN_RE, DISPLAY_CLOSE_RE } from '../lib/utils/held-edit-display';
import {
  parseHeldEdits, SEARCH_MARKER, REPLACE_MARKER, DIVIDER_MARKER, CREATE_OPEN_MARKER, CREATE_CLOSE_MARKER,
} from '../lib/agents/harness/held-bytes/edits';

let passed = 0, failed = 0;
function check(name: string, ok: boolean, detail = '') {
  if (ok) { passed++; console.log(`✅ ${name}`); } else { failed++; console.log(`❌ ${name}${detail ? ' — ' + detail : ''}`); }
}
const blocksOf = (t: string) => JSON.stringify(parseHeldEdits(t).blocks.map(b => ({
  s: b.section, op: b.op, h: b.handle, on: b.onHandle, p: b.path, c: b.count, search: b.search, replace: (b as { replace?: string[] }).replace,
})));

// The shape in the 2026-12-01 screenshot (a network Author's package), bare.
const BARE = [
  '## 2. Held File Edits', '', '### H1 (/network/base/ceos2-startup.cfg): new interface Loopback14', '',
  `${SEARCH_MARKER} H1`, ' ip address 10.99.0.24/32', '!', 'router bgp 65002', DIVIDER_MARKER,
  ' ip address 10.99.0.24/32', '!', 'interface Loopback14', ' description telemetry-exporter', ' ip address 10.99.0.3/32',
  '!', 'router bgp 65002', REPLACE_MARKER, '',
  '### H1: BGP advertisement', '', `${SEARCH_MARKER} H1`, '   network 10.99.0.24/32', DIVIDER_MARKER,
  '   network 10.99.0.24/32', '   network 10.99.0.3/32', REPLACE_MARKER, '', 'No edit is issued against H2.', '',
  '## 3. Held File Rollback', '', 'restore H1', '',
].join('\n');

// M1 marker parity — a grammar change to the markers must move the display helper with it.
check('M1 opener matches SEARCH_MARKER and CREATE_OPEN_MARKER', DISPLAY_OPEN_RE.test(`${SEARCH_MARKER} H1`) && DISPLAY_OPEN_RE.test(`${CREATE_OPEN_MARKER} H2 on H1 a/b.yaml`));
check('M1 closer matches REPLACE_MARKER and CREATE_CLOSE_MARKER', DISPLAY_CLOSE_RE.test(REPLACE_MARKER) && DISPLAY_CLOSE_RE.test(CREATE_CLOSE_MARKER));
check('M1 the divider is not an opener or closer', !DISPLAY_OPEN_RE.test(DIVIDER_MARKER) && !DISPLAY_CLOSE_RE.test(DIVIDER_MARKER));

// W1 bare blocks are wrapped, one fence each, and the parser reads the same blocks.
const wrapped = fenceBareHeldEditBlocks(BARE);
const parsedBare = parseHeldEdits(BARE);
check('W1 the fixture parses as two replace blocks in the edits section', parsedBare.blocks.length === 2 && parsedBare.blocks.every(b => b.section === 'edits' && b.op === 'replace'), blocksOf(BARE));
check('W1 two fences added (4 fence lines)', (wrapped.match(/^```text$/gm) ?? []).length === 2 && (wrapped.match(/^```$/gm) ?? []).length === 2);
check('W1 the parser reads identical blocks before and after wrapping', blocksOf(BARE) === blocksOf(wrapped));
check('W1 nothing outside the blocks moves', wrapped.replace(/^```(text)?\n/gm, '') === BARE);
check('W1 no ambiguity introduced', parseHeldEdits(wrapped).ambiguous.length === 0);

// I1 idempotent, and a block already fenced is untouched.
check('I1 wrapping twice changes nothing', fenceBareHeldEditBlocks(wrapped) === wrapped);
const FENCED = ['## Held File Edits', '```', `${SEARCH_MARKER} H1`, 'a', DIVIDER_MARKER, 'b', REPLACE_MARKER, '```'].join('\n');
check('I1 an already-fenced block is untouched', fenceBareHeldEditBlocks(FENCED) === FENCED);
const TILDE = ['~~~', `${SEARCH_MARKER} H1`, 'a', DIVIDER_MARKER, 'b', REPLACE_MARKER, '~~~'].join('\n');
check('I1 a ~~~-fenced block is untouched', fenceBareHeldEditBlocks(TILDE) === TILDE);

// U1 malformed or unrelated text is left exactly as written.
const UNCLOSED = ['## Held File Edits', `${SEARCH_MARKER} H1`, 'a', DIVIDER_MARKER, 'b'].join('\n');
check('U1 a block with no closing marker is untouched', fenceBareHeldEditBlocks(UNCLOSED) === UNCLOSED);
const TWO_OPENERS = [`${SEARCH_MARKER} H1`, 'a', `${SEARCH_MARKER} H2`, 'b', DIVIDER_MARKER, 'c', REPLACE_MARKER].join('\n');
const two = fenceBareHeldEditBlocks(TWO_OPENERS);
check('U1 an opener without its own close is left bare; the next well-formed block is wrapped',
  two.startsWith(`${SEARCH_MARKER} H1\na\n\`\`\`text\n${SEARCH_MARKER} H2`), two);
const PLAIN = '# Report\n\nNo edits here.\n\n```\ncode\n```\n';
check('U1 text with no markers is returned unchanged (same string)', fenceBareHeldEditBlocks(PLAIN) === PLAIN);
check('U1 empty input', fenceBareHeldEditBlocks('') === '');

// C1 create blocks.
const CREATE = ['## Held File Edits', `${CREATE_OPEN_MARKER} H3 on H1 apps/new.yaml`, 'kind: ConfigMap', CREATE_CLOSE_MARKER].join('\n');
const createWrapped = fenceBareHeldEditBlocks(CREATE);
check('C1 a create block is wrapped', createWrapped.includes(`\`\`\`text\n${CREATE_OPEN_MARKER} H3`));
check('C1 the parser reads the same create block', blocksOf(CREATE) === blocksOf(createWrapped));

// B1 backticks inside a block get a longer fence, so the block cannot close early.
const TICKS = [`${SEARCH_MARKER} H1`, 'cmd: ```x```', DIVIDER_MARKER, 'cmd: y', REPLACE_MARKER].join('\n');
const ticks = fenceBareHeldEditBlocks(TICKS);
check('B1 a block holding ``` gets a ```` fence', ticks.startsWith('````text\n') && ticks.endsWith('\n````'), ticks);

console.log(`\nheld edit display: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
