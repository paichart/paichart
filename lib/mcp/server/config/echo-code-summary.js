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
 */
const { createHash } = require('crypto');

const ECHO_CODE_SUMMARY_MIN_CHARS = 1000;

/** The arguments as the result ECHO shows them: a long string `code` replaced by its summary; the SAME object otherwise. */
function withLongCodeSummarisedForEcho(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return args;
  const code = args.code;
  if (typeof code !== 'string' || code.length <= ECHO_CODE_SUMMARY_MIN_CHARS) return args;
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

module.exports = { withLongCodeSummarisedForEcho, ECHO_CODE_SUMMARY_MIN_CHARS };
