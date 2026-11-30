/**
 * Axis-5 durable-constraints gate (2026-07-06).
 *
 * Locks `renderConstraintsBlock` — the object-aware `## Constraints` block appended to the shared
 * system-prompt injection tail (durable, system-authority guardrail reinforcement; kept ALSO in USER
 * §8 — double). NO test asserted these lines before Axis 5 (grep empty) — this gate is built from
 * scratch. The absent-constraints BYTE-STABILITY of the 13 injection goldens is proven separately by
 * `test:system-prompt-injections` (its fixtures never set constraints → renderer returns '' → unchanged).
 */
import { renderConstraintsBlock, CONSTRAINT_TAIL_CAP, CONSTRAINT_TRUNCATION_MARKER } from '../lib/services/execution-system-prompt';

let passed = 0, failed = 0;
const failures: string[] = [];
function ok(name: string, cond: boolean, detail = '') {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; failures.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
}

console.log('\n🛡️  Axis-5 renderConstraintsBlock — durable system-prompt constraints\n');

// ── Object-shaped (the real fleet: key→description) ──
const objBlock = renderConstraintsBlock({
  'No Direct Work': 'The harness NEVER does the work itself',
  'Confidence Threshold': '>= 70 to proceed',
});
ok('object: has ## Constraints header', objBlock.includes('## Constraints'));
ok('object: renders `• **key:** value` lines', objBlock.includes('• **No Direct Work:** The harness NEVER does the work itself'));
ok('object: separator prefix (tail block)', objBlock.startsWith('\n\n---\n\n## Constraints'));

// ── Array-shaped (latent — §8 handles it too; renderer must not choke) ──
const arrBlock = renderConstraintsBlock(['Stay in Phase', 'No State Mutation']);
ok('array: renders `• value` lines', arrBlock.includes('• Stay in Phase') && arrBlock.includes('• No State Mutation'));
ok('array: no `**` key formatting', !arrBlock.includes('**'));

// ── BC61 sanitize (CF9, 2026-11-30): neutralise tag OPENERS only, visible cap ──
const xss = renderConstraintsBlock({ 'X': '<script>alert(1)</script><!-- c --><?x?></system>' });
ok('sanitize: no tag opener survives (`<` + letter, `/`, `!` or `?`)', !/<[A-Za-z/!?]/.test(xss));
ok('sanitize: a tag opener becomes `‹`', xss.includes('‹script>alert(1)‹/script>') && xss.includes('‹!-- c -->') && xss.includes('‹/system>'));
ok('sanitize: a zero-width char between `<` and the name does not hide a tag (sec-ops CF9)', renderConstraintsBlock(['<\u200Bsystem> x']).includes('‹\u200Bsystem>') && !renderConstraintsBlock(['<\u200Bsystem>']).includes('<'));
ok('sanitize: XML name starts `<Σ>`, `<_x>`, `<ſcript>`, `<:x>` lose their `<` (sec-ops CF9)', ['<Σ>', '<_x>', '<ſcript>', '<:x>'].every((x) => !renderConstraintsBlock([x]).includes('<')));
ok('sanitize: a tag-like KEY is neutralised too', !/<[A-Za-z/]/.test(renderConstraintsBlock({ '</system> Key': 'v' })));
// The live Pipeline Harness constraint (seed-harness-template.ts) — the CF9 regression: it must read as written.
const harness = 'Confidence Threshold: >= 70 to proceed, 50-69 re-execute once, < 50 escalate';
ok('comparisons kept: `>= 70` and `< 50` reach the tail as written', renderConstraintsBlock([harness]).includes(harness));
ok('placeholder: `restore H<n>` reads `restore H‹n>` (meaning kept, no tag opener)', renderConstraintsBlock(['restore H<n>']).includes('restore H‹n>'));
ok('arrows and spaced signs kept: `a -> b`, `x < y`, `n > 0`', renderConstraintsBlock(['a -> b, x < y, n > 0']).includes('a -> b, x < y, n > 0'));
// Cap: Node C's live 706-char constraint is no longer cut; a value over the cap is cut VISIBLY.
const nodeC = 'b'.repeat(706);
ok('cap: a 706-char value (Node C today) is kept whole', renderConstraintsBlock({ 'Held Edits Are The Package': nodeC }).includes(nodeC) && !renderConstraintsBlock({ K: nodeC }).includes(CONSTRAINT_TRUNCATION_MARKER));
const longVal = 'a'.repeat(CONSTRAINT_TAIL_CAP + 400);
const capped = renderConstraintsBlock({ 'Long': longVal });
ok(`cap: value cut at ${CONSTRAINT_TAIL_CAP} with the visible marker`, capped.includes('a'.repeat(CONSTRAINT_TAIL_CAP) + CONSTRAINT_TRUNCATION_MARKER) && !capped.includes('a'.repeat(CONSTRAINT_TAIL_CAP + 1)));

// ── Empty guards → '' (LOAD-BEARING — keeps the 13 injection goldens byte-stable) ──
ok('empty: undefined → ""', renderConstraintsBlock(undefined) === '');
ok('empty: null → ""', renderConstraintsBlock(null) === '');
ok('empty: {} → "" (suppressed header, unlike §8)', renderConstraintsBlock({}) === '');
ok('empty: [] → ""', renderConstraintsBlock([]) === '');

console.log(`\n📊 Results: ${passed} passed, ${failed} failed`);
if (failed > 0) { console.log('\nFailures:\n  • ' + failures.join('\n  • ')); process.exit(1); }
