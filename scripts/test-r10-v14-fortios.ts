/**
 * R10 v14 (R10-FORTIOS-SECRETS-IN-CLEAR, 2026-12-27) — FortiOS credentials through the four redaction paths.
 * SYNTHETIC text only: no real FortiOS configuration has been read. Every value below is made up; credential words are assembled at
 * runtime where the repository's secret scanner would otherwise read the fixture as a leak.
 */
import { performance } from 'perf_hooks';
import * as fs from 'fs';
import * as path from 'path';
import { redactArtifactSecrets, redactSecretsDeep, redactSerializedLeaf, redactArtifactsForPersist, PLACEHOLDER, R10_VERSION } from '../lib/agents/harness/redact-artifact-secrets';
import { canonicalBase } from '../lib/agents/harness/held-bytes/canonical-text';
import { compareGitWithDevice } from '../lib/agents/harness/git-device-comparison';

let passed = 0; let failed = 0;
function check(name: string, cond: unknown, detail = ''): void {
  if (cond) passed++; else { failed++; console.error(`❌ ${name}${detail ? `\n   ${detail}` : ''}`); }
}
const B = 'Synth3tic' + 'QmFzZTY0Qmxvyg7+/Zz0AbCdEf' + '==';   // an ENC blob
const W = 'SynthLettersOnly';                                // a letters-only plaintext value
const V = 'Synth3ticPw9';                                    // a shaped plaintext value
const plain = (t: string) => redactArtifactSecrets(t);
const deep = (t: string) => (redactSecretsDeep({ f: t }).value as { f: string }).f;

console.log('🧾 R10 v14 — FortiOS credentials (four paths)\n');
check('R10_VERSION is 14 or later', Number(R10_VERSION.split('/')[1]) >= 14, R10_VERSION);

// ── 1. a whole configuration: every secret goes, everything else survives, on all four paths ─────────────────────────────────
const CONFIG = `#config-version=FGVM64-7.4.4-FW-build2662-240514:opmode=0:vdom=0:user=admin
config system global
    set hostname "fw1"
end
config system password-policy
    set status enable
    set reuse-password enable
end
config system interface
    edit "port1"
        set ip 192.0.2.1 255.255.255.0
        set allowaccess ping https
    next
end
config system admin
    edit "admin"
        set accprofile "super_admin"
        set password ENC ${B}1
    next
end
config system snmp community
    edit 1
        set name "public"
        config hosts
            edit 1
                set ip 198.51.100.9 255.255.255.255
            next
        end
        set events cpu-high mem-low
    next
    edit 2
        set name "${V}rw"
    next
end
config system snmp user
    edit "monitor"
        set auth-pwd ENC ${B}2
        set priv-pwd ENC ${B}3
    next
end
config user radius
    edit "rad1"
        set server "198.51.100.20"
        set secret ENC ${B}4
        set secondary-secret "two words ${W}"
    next
end
config user tacacs+
    edit "tac1"
        set key ENC ${B}5
        set secondary-key ${V}k
    next
end
config vpn ipsec phase1-interface
    edit "vpn1"
        set psksecret ENC ${B}6
        set psksecret-remote ${W}
    next
end
config wireless-controller vap
    edit "staff"
        set passphrase ENC ${B}7
        set sae-password "a9\\"${W}tail"
    next
end
config system vendor-thing
    edit 1
        set some-new-attribute ENC ${B}8
    next
end
config firewall policy
    edit 10
        set name "allow-web"
        set srcintf "port1"
        set action accept
    next
end
`;
const SECRETS = ['1', '2', '3', '4', '5', '6', '7', '8'].map((n) => B + n).concat(['"public"', `${V}rw`, `two words ${W}`, `${V}k`, W, 'tail']);
const linesHold = (a: string, b: string) => { const x = a.split('\n'); const y = b.split('\n'); return x.length === y.length && x.every((l, i) => l === y[i] || y[i].includes(PLACEHOLDER)); };
{
  const p1 = plain(CONFIG); const p2 = deep(CONFIG);
  const p3 = redactArtifactsForPersist({ finalResponse: `the community ${V}rw was seen`, toolCalls: [{ tool: 'read', result: { content: [{ type: 'text', text: CONFIG }] } }] }, `Seen \`${B}6\`.`);
  const p4 = canonicalBase(CONFIG, { redact: true });
  const p3s = JSON.stringify(p3.resultJson) + p3.reportMd;
  for (const s of SECRETS) {
    check(`whole config — plain: gone: ${s.slice(0, 18)}…`, !p1.redacted.includes(s));
    check(`whole config — deep: gone: ${s.slice(0, 18)}…`, !p2.includes(s));
    check(`whole config — persist, with bare restatements: gone: ${s.slice(0, 18)}…`, !p3s.includes(s) && !p3s.includes(s.replace(/"/g, '\\"')));
  }
  check('whole config — 14 values redacted, no more', p1.redactedCount === 14, String(p1.redactedCount));
  check('whole config — line count and every untouched line hold', linesHold(CONFIG, p1.redacted));
  check('whole config — deep equals plain', p2 === p1.redacted);
  check('whole config — held base is the plain text, version stamped', p4.ok && p4.B === p1.redacted && p4.redactorVersion === R10_VERSION, JSON.stringify(p4).slice(0, 200));
  check('whole config — idempotent', plain(p1.redacted).redacted === p1.redacted && plain(p1.redacted).redactedCount === 0);
  for (const keep of ['#config-version=FGVM64-7.4.4', 'set hostname "fw1"', 'set reuse-password enable', 'set allowaccess ping https', 'set name "allow-web"', `set password ENC ${PLACEHOLDER}`, `set name "${PLACEHOLDER}"`, 'set events cpu-high mem-low', `set sae-password "${PLACEHOLDER}"`])
    check(`whole config — kept: ${keep}`, p1.redacted.includes(keep));
  const crlf = CONFIG.replace(/\n/g, '\r\n'); const pc = plain(crlf);
  check('CRLF text: the same 14 values, every \\r kept', pc.redactedCount === 14 && pc.redacted === p1.redacted.replace(/\n/g, '\r\n'), String(pc.redactedCount));
  const flat = plain(CONFIG.replace(/^[ \t]+/gm, ''));
  check('no indentation: the same 14 values', flat.redactedCount === 14 && flat.redacted === p1.redacted.replace(/^[ \t]+/gm, ''), String(flat.redactedCount));
  // the Git-versus-device comparison quotes lines: a rotated secret reads equal and never appears
  const cmp = JSON.stringify(compareGitWithDevice(CONFIG, CONFIG.replace(`${B}6`, `${B}9`).replace(`${V}rw`, `${V}zz`)));
  check('comparison: two different secrets compare equal and are never quoted', cmp.includes('"differencesTotal":0') && !cmp.includes('Synth'), cmp);
}

// ── 2. one line, no context: exact outputs. null = byte-identical, count 0 ───────────────────────────────────────────────
const P = PLACEHOLDER;
const EXACT: Array<[string, string | null]> = [
  [`    set psksecret ENC ${B}`, `    set psksecret ENC ${P}`],
  [`set anything-at-all ENC ${B}`, `set anything-at-all ENC ${P}`],
  [`set psksecret ${V}`, `set psksecret ${P}`],
  [`set password "${V} and more"`, `set password "${P}"`],
  [`set secret ${V} # rotate`, `set secret ${P} # rotate`],
  [`set psksecret ${W}`, null],                              // letters only, no context: named residual
  ['set the ENC variable before you start', null], ['set password to the value in the vault', null], ['set password ENC <paste here>', null],
  ['set password-policy enable', null], ['set password-expire 2027-01-01', null], ['set reuse-password 5', null], ['set ssh-public-key1 "ssh-rsa AAAAB3Nza"', null],
  ['set psksecret ${env:PSK_1}', null], ['set psksecret "<PSK-1>"', null], ['set psksecret {{ .Values.psk1 }}', null], [`set psksecret ENC ${P}`, null], [`set psksecret "${P}"`, null],
  // sec-ops review B1 / B2 / S2 / S4 / N1 / N2 / N6
  [`set password = '${V}'`, null], [`set secret = "${V}"`, null], [`set password := "${V}"`, null], [`set password "=abc 12"`, `set password "${P}"`],
  [`set password ${V} OldPassw0rd1`, `set password ${P}`], [`set password ENC ${B} OldPassw0rd1`, `set password ENC ${P}`], [`set password '${V} long secret'`, `set password '${P}'`],
  [`set password "$USER" "${V}"`, `set password "${P}"`], [`set password "a9\\"${W}"`, `set password "${P}"`], [`set md5-key 1 ENC ${B}`, `set md5-key 1 ENC ${P}`], [`set password ENC "${B}"`, `set password ENC "${P}"`],
  [`fw1 (vpn1) # set psksecret ENC ${B}`, `fw1 (vpn1) # set psksecret ENC ${P}`], [`fw1 (admin) # set password ${V}`, `fw1 (admin) # set password ${P}`], [`--More--              set psksecret ENC ${B}`, `--More--              set psksecret ENC ${P}`],
  [`set password a1${'b'.repeat(800)}`, `set password ${P}`], [`set password "a1 ${'b'.repeat(800)}"`, `set password "${P}"`],
  [`#private-encryption-key=${V}abc`, `#private-encryption-key=${P}`], [`set privatekey ${V}`, `set privatekey ${P}`],
  ['set password first.', null], ['set secret rotation.', null], ['set this ENC section/part', null], ['set keytab /etc/krb5.keytab', null],
  ['set name "allow-web-2026"', null], ['set key "X-Trace-2026"', null], ['  the admin set password 1234abcd yesterday', null],
];
for (const [line, want] of EXACT) {
  const r = plain(line);
  check(`exact: ${line.slice(0, 46)}`, r.redacted === (want ?? line) && r.redactedCount === (want === null ? 0 : 1), r.redacted);
}

// ── 3. inside a FortiOS context: exact outputs of the scan's own decisions ───────────────────────────────────────────────
const CTX: Array<[string, string, string | null]> = [
  ['config user local', `set passwd ${W}`, `set passwd ${P}`],
  ['config user local', `set passwd "${W}`, `set passwd "${P}`],                    // a value that continues on the next line
  ['config user tacacs+', 'set key Content-Type', null],                            // a bare `key` needs a secret-shaped value
  ['config system automation-action', 'set key "Content-Type"', null],
  ['config system global', 'set password to the value in the vault', null],         // prose under a config line
  ['config system global', 'set save-password enable', null], ['config user local', 'set passwd ********', null], ['config user local', 'set passwd ""', null],
  ['config user local', 'set passwd ${PW}', null], ['config user local', 'set passwd <PASSWORD>', null],
  ['config system snmp community', 'set name <community>', null], ['config system snmp communityx', `set name ${V}`, null],
  ['config system snmp community\n edit 1\n config hosts', `set name ${V}`, null],  // a nested block's name
  ['config system snmp community\nend', `set name ${V}`, null],                      // after the block
  ['config system snmp community\n```', `set name ${V}`, null],                      // after the fence
  ...['enc-key', 'auth-key', 'preshared-key', 'secret-token', 'auth-string', 'auth-password-l1', 'auth-password-l2', 'ddns-key', 'mpsk-key', 'keytab', 'md5-key 1', 'md5-key', 'client-secret', 'key-string'].map((n): [string, string, string] => ['config vpn ipsec manualkey-interface', `set ${n} ${W}`, `set ${n} ${P}`]),
  ['config switch-controller snmp-community', `set name ${W}`, `set name ${P}`], ['config switch-controller managed-switch\n config snmp-community', `set name ${W}`, `set name ${P}`],
  ['config wireless-controller snmp\n config community', `set name ${W}`, `set name ${P}`], ['fw1 # config system snmp community', `fw1 (1) # set name ${W}`, `fw1 (1) # set name ${P}`],
  ['config system automation-action\n config http-headers', 'set key "X-Trace-2026"', null], ['config system automation-action\n config http-headers\n end', `set key "${V}"`, `set key "${P}"`],
  ['config user local', 'set save-password yes', null], ['config user local', 'set login-passwd default', null], ['config user local', `set passwd = '${W}'`, null],
  // sec-ops re-review: F3, the PEM marker, a kept first word, Junos punctuation
  ...['AK1abcdefgh', 'ab_1-B', '$1$abcdefg$hijklmnop'].map((v): [string, string, string] => ['config system admin', `set password ENC ${v}`, `set password ENC ${P}`]),
  ['config system admin', 'set password ENC <blob>', null], ['config system admin', 'set password ENC ****', null],
  ['config vpn certificate local', `set private-key "-----${'BEGIN'} PRIVATE KEY-----`, null],
  ['config system admin', `set password "" "${V}"`, `set password "${P}"`], ['config system admin', `set password enable ${V}`, `set password ${P}`],
  ['config system admin', `set secret "${V}"; ## SECRET-DATA`, `set secret "${P}"; ## SECRET-DATA`],
  ['config terminal', `set passwd ${W}`, null], ['the config system uses defaults', `set passwd ${W}`, null],   // not FortiOS
];
for (const [ctx, line, want] of CTX) {
  const t = `${ctx}\n${line}`; const r = plain(t);
  check(`context: ${ctx.replace(/\n/g, ' ⏎ ')} ⏎ ${line}`, r.redacted === `${ctx}\n${want ?? line}` && r.redactedCount === (want === null ? 0 : 1), r.redacted);
}
{ // Junos and EOS text beside it is not touched by the new rules
  const other = 'set system host-name r1\nset interfaces ge-0/0/0 unit 0 family inet address 192.0.2.1/24\nrouter bgp 65002\n   network 10.99.0.2/32\n';
  check('Junos set lines and EOS blocks: byte-identical', plain(other).redacted === other);
}

// ── 4. arm 2: a truncated serialized leaf ─────────────────────────────────────────────────────────────────────────────────
{
  const leaf = (s: string) => `{"c":"${'x'.repeat(60)}\\n${s}\\nnext: 1`;
  for (const [n, s, sec] of [['ENC', `    set psksecret ENC ${B}`, B], ['plaintext', `    set passwd ${V}`, V], ['quoted', `    set passwd \\"${V} two\\"`, V], ['a JSON escape inside', `    set passwd \\"${V}\\u0026tail\\"`, 'tail'], ['unterminated', `    set passwd \\"${V}`, V], ['id before ENC', `    set md5-key 1 ENC ${B}`, B], ['two values', `    set password ${V} OldPassw0rd1`, 'OldPass'], ['an escaped slash in the blob', `    set secret ENC ${B.replace('//', '\\/\\/')}`, 'Zz0AbCdEf']] as Array<[string, string, string]>) {
    const out = redactSerializedLeaf(leaf(s)).redacted;
    check(`arm 2 — ${n}: redacted, the encoded newlines kept`, !out.includes(sec) && out.includes(P) && out.endsWith('\\nnext: 1'), out);
  }
  { const o = redactSerializedLeaf(`${'x'.repeat(60)}\\nset password \\"a1\nREAL LINE 2 keep\nREAL LINE 3 keep\n"x"`).redacted; check('arm 2 — F2: a real newline ends the value', o.includes('REAL LINE 2 keep\nREAL LINE 3 keep'), o); }
  { const o = redactSerializedLeaf(leaf(`set passwd \\"${V}\\ttail\\"`)).redacted; check('arm 2 — an encoded tab inside a quoted value: no tail', !o.includes('tail'), o); }
  check('arm 2 — an assignment operator is never taken for the value', redactSerializedLeaf(leaf(`set password = ${V}`)).redacted.includes('password = '));
  check('arm 2 — a letters-only value and a community name are NAMED RESIDUALS', redactSerializedLeaf(leaf(`config system snmp community\\n set name ${V}`)).redacted.includes(V));
}

// ── 5. structured fields (a FortiOS REST answer) ───────────────────────────────────────────────────────────────────────────
{
  const r = redactSecretsDeep({ psksecret: W, 'psksecret-remote': W, 'auth-pwd': W, priv_pwd: W, passwd: V, name: 'vpn1', psk_mode: 'main' }).value as Record<string, string>;
  check('structured: the five credential fields go, the others stay', ['psksecret', 'psksecret-remote', 'auth-pwd', 'priv_pwd', 'passwd'].every((k) => r[k] === P) && r.name === 'vpn1' && r.psk_mode === 'main', JSON.stringify(r));
}

// ── 5b. RECALL AGAINST THE VENDOR'S OWN LIST: every attribute Fortinet's Terraform provider marks Sensitive (not a list we wrote) ──────
{
  const vendor = Object.keys((JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/r10-fortios-vendor-sensitive.json'), 'utf8')) as { sensitive: Record<string, string> }).sensitive);
  const inBlock = (n: string, v: string) => plain(`config system x\n  edit 1\n    set ${n} ${v}\n`).redacted;
  /** Marked Sensitive by the vendor and deliberately not taken in PLAINTEXT. The ENC form is always taken. */
  const NOT_TAKEN: Record<string, string> = { 'public-key': 'a public key', 'bmr-hostname': 'a host name', 'sso-attribute-key': 'the name of a RADIUS attribute value, not a credential' };
  const GATED = ['key', 'secondary-key', 'tertiary-key']; // letters-only stays: the same word names an HTTP header
  check('vendor list: 90 or more attributes read', vendor.length >= 90, String(vendor.length));
  const missEnc = vendor.filter((n) => inBlock(n, `ENC ${B}`).includes(B));
  const missShaped = vendor.filter((n) => inBlock(n, `"${V}"`).includes(V));
  const missLetters = vendor.filter((n) => inBlock(n, W).includes(W));
  check('vendor list: every ENC value goes', missEnc.length === 0, missEnc.join(' '));
  check('vendor list: every shaped plaintext value goes, except the named ones', missShaped.sort().join() === Object.keys(NOT_TAKEN).sort().join(), missShaped.join(' '));
  check('vendor list: every letters-only plaintext value goes, except the named and the gated ones', missLetters.sort().join() === [...Object.keys(NOT_TAKEN), ...GATED].sort().join(), missLetters.join(' '));
}

// ── 6. timing: 1 MB of each hostile shape stays linear (bar 1.5 s; a miss is re-judged by growth, never by the clock alone) ──────────
{
  const ms = (f: () => void) => { let best = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); f(); best = Math.min(best, performance.now() - t); if (best < 1500) break; } return best; };
  const fill = (unit: string, n = 1_000_000) => unit.repeat(Math.ceil(n / unit.length)).slice(0, n);
  const heads = ['set a-', 'set aaaa-aaaa ', 'set password "', 'set password "a', 'set password ENC ', 'set x ENC a', 'config system x\nset passwd "\\', 'config system snmp community\nset name "a\n', 'config ', 'a-secret-'];
  for (const h of heads) for (const sep of ['', '\n', '\r', '\u2028', '\\n']) {
    const input = 'config system global\n' + fill(h + sep);
    for (const [arm, f] of [['plain', redactArtifactSecrets], ['arm 2', redactSerializedLeaf]] as Array<[string, (t: string) => unknown]>) {
      const full = ms(() => f(input));
      check(`timing ${arm} ${JSON.stringify(h + sep)}: ${Math.round(full)} ms`, full < 1500 || full / ms(() => f(input.slice(0, input.length / 2))) < 3);
    }
  }
}

// sec-ops N1: a very long quoted value must never throw on the write path
{ let ok = false; try { ok = !plain(`config user local\nset passwd "${'a'.repeat(16_000_000)}"`).redacted.includes('aaaa'); } catch { ok = false; } check('a 16 MB quoted value: redacted, no throw', ok); }
{ let ok = false; try { ok = !redactSerializedLeaf('x'.repeat(60) + '\\nset password ' + 'a1 '.repeat(2_700_000)).redacted.startsWith('x'.repeat(60) + '\\nset password a1'); } catch { ok = false; } check('arm 2: an 8 MB multi-word value: redacted, no throw', ok); }
// the echo pass takes each of two values on one line
{ const r = redactArtifactsForPersist({ finalResponse: 'x', c: `set password ${V} OldPassw0rd1` }, 'the old one was OldPassw0rd1.'); check('echo: the second value restated bare is redacted', !(r.reportMd ?? '').includes('OldPassw0rd1')); }
// F1: the words of a sentence, or of one quoted value, are never echo literals of their own
{ const r = redactArtifactsForPersist({ finalResponse: 'x', c: `set password ${V} on core-fw-01.example.com via https://vault.example.com/ui` }, 'core-fw-01.example.com is healthy; see https://vault.example.com/ui'); check('echo: a host name on the same line is not blanked elsewhere', r.reportMd === 'core-fw-01.example.com is healthy; see https://vault.example.com/ui', String(r.reportMd)); }
{ const r = canonicalBase('config vpn ipsec phase1-interface\n edit "wan-uplink-1"\n  set psksecret "vpn to wan-uplink-1 at site-sydney-02"\n next\nend\n', { redact: true }); check('held file: a tunnel name inside a quoted passphrase does not refuse the file', r.ok && r.B.includes('edit "wan-uplink-1"'), JSON.stringify(r).slice(0, 160)); }

console.log(`${failed === 0 ? '✅' : '❌'} Passed: ${passed}  Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
