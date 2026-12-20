/**
 * ECHO-CODE-SUMMARY (2026-12-11, owner: mcp-hub; record: cline_docs/reviews/hub-named-query-2026-12-11/ECHO-FIX.md)
 *
 * A successful `services.call` result echoes the arguments it was called with. When a caller sends a long `code` argument (a
 * code-mode service such as Cloudflare `execute`), that echo repeated the whole program back to the caller: ~11K of a 31.7K
 * result on the triage Acquirer's call, which cost a reading agent 2 of its 7 pager windows.
 *
 * This helper replaces a `code` STRING longer than ECHO_CODE_SUMMARY_MIN_CHARS with facts about it — its sha256, its length in
 * characters and in UTF-8 bytes — in the RESULT ECHO ONLY. It never changes:
 *   - the bytes forwarded to the service (`callArguments`);
 *   - what the call gate scans;
 *   - the `mcp_interactions` record (the forensic copy of what ran keeps the full code — written before the echo is summarised);
 *   - the Activity row;
 *   - any other argument, or any call without a long string `code`.
 * The caller already holds the code: it is in its own tool call.
 *
 * Narrow on purpose (named-query decision D13 "not now" for every other argument): held-bytes capture and device-source facts
 * read the echoed arguments of Git and device reads, which carry no `code`.
 *
 * ECHO-CODE-OBJECT-FORGERY (2026-12-18, sec-ops; register OPEN-REGISTER-2026-09-23.md, review
 * cline_docs/reviews/source-adapters-2026-12-17/P5-LANE-W2-sec-ops.md § 4, synthesis C2 part 1): the summary above is read as a
 * PLATFORM fact (`raw-tool-witness.ts` takes `codeSha256` from it; SBPW compares it with the brief's step-1 code). A caller that
 * sends a NON-string `code` — e.g. `{codeSha256: '<the brief's sha>', echoed: false}` — used to get that object echoed unchanged,
 * and the witness read the caller's object as the hub's summary. Now a non-string `code` is NEVER echoed: it is replaced by a closed
 * marker `{ codeType, echoed: false, notCode: true }` (codeType = its JSON type: object / array / number / boolean / null). The
 * marker carries no caller value and no `codeSha256`; the witness accepts only the exact summary shape and never a marker. The
 * forwarded bytes, the gate scan and the interaction row are unchanged (as above). Measured before the fix: 0 object `code`
 * arguments ever (0/102 interactions, 0/406 stored calls), so no stored echo the witness reads moves.
 */
const { createHash } = require('crypto');

const ECHO_CODE_SUMMARY_MIN_CHARS = 1000;

/** The JSON type of a non-string value, as a closed word (jsonb_typeof's names). */
function jsonTypeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  const t = typeof v;
  if (t === 'object' || t === 'number' || t === 'boolean') return t;
  return 'other'; // undefined / function / bigint / symbol cannot come over JSON; closed word, never the value
}

/** The closed marker that replaces a non-string `code` in the echo. No caller value, no codeSha256. */
function nonStringCodeMarker(code) {
  return { codeType: jsonTypeOf(code), echoed: false, notCode: true };
}

/** The arguments as the result ECHO shows them, for the `code` key only: a non-string `code` replaced by the closed marker; the
 *  SAME object otherwise (a string `code`, no `code` key, or not an arguments object). */
function withNonStringCodeMarkedForEcho(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args;
  if (!Object.prototype.hasOwnProperty.call(args, 'code')) return args;
  const code = args.code;
  if (typeof code === 'string' || code === undefined) return args;
  return { ...args, code: nonStringCodeMarker(code) };
}

/** The arguments as the result ECHO shows them: a long string `code` replaced by its summary; a non-string `code` replaced by the
 *  closed marker; the SAME object otherwise. */
function withLongCodeSummarisedForEcho(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args;
  const code = args.code;
  if (typeof code !== 'string') return withNonStringCodeMarkedForEcho(args);
  if (code.length <= ECHO_CODE_SUMMARY_MIN_CHARS) return args;
  const bytes = Buffer.from(code, 'utf8');
  return {
    ...args,
    code: {
      codeSha256: createHash('sha256').update(bytes).digest('hex'),
      codeChars: code.length,
      codeBytes: bytes.length,
      echoed: false,
    },
  };
}

module.exports = { withLongCodeSummarisedForEcho, withNonStringCodeMarkedForEcho, ECHO_CODE_SUMMARY_MIN_CHARS };
