/**
 * R10 v15 + config-hierarchy v2 (SRL-FLAT-SECRETS-IN-CLEAR, SRL-FLAT-FORM-CERTIFICATE, 2026-12-28): Nokia one-line statements.
 * The line SHAPES are from two real SR Linux 26.7.2 containers (.claude/knowledge/pipelines/network-provisioning/phase4-srl-rig) and from
 * containerlab's own SR OS / SR Linux files; every VALUE is invented.
 */
import { redactArtifactSecrets, redactSecretsDeep, redactSerializedLeaf, PLACEHOLDER as P, R10_VERSION } from '../lib/agents/harness/redact-artifact-secrets';
import { compareGitWithDevice } from '../lib/agents/harness/git-device-comparison';
import { configStatements } from '../lib/agents/harness/config-hierarchy';

let passed = 0; let failed = 0;
function check(name: string, cond: unknown, detail = ''): void { if (cond) passed++; else { failed++; console.error(`❌ ${name}${detail ? `\n   ${detail}` : ''}`); } }
const plain = redactArtifactSecrets;
const AES = '$aes' + '1$' + 'Synth3ticSalt8=$' + 'Synth3ticBl0b+/' + 'abcdefgh==';
const YES = '$y' + '$j9T$' + 'Synth3ticSalt7/$' + 'Synth3ticYescryptHash.' + 'abcdefghijklmnopqrs';
const W = 'SynthLettersOnly'; const V = 'Synth3ticPw9';
check('R10_VERSION is 15 or later', Number(R10_VERSION.split('/')[1]) >= 15, R10_VERSION);

// every setting Nokia's own YANG model (v26.7.2, 61f9d9d) types as routing-password / macsec-password / user-password / crypt-hash /
// grub-password, plus `key` (TLS) and `community`, which its running display encrypts
const VENDOR = ['auth-password', 'authentication-key', 'cak', 'grub-password', 'key-value', 'password', 'secret-key', 'shared-secret'];
for (const n of VENDOR) for (const [k, v] of [['cipher', AES], ['letters', W], ['quoted', `"${V} two"`]]) {
  const r = plain(`set / system thing x ${n} ${v}`);
  check(`vendor list: ${n}, ${k}`, r.redacted === `set / system thing x ${n} ${v.startsWith('"') ? `"${P}"` : P}` && r.redactedCount === 1, r.redacted);
}
const EXACT: Array<[string, string | null]> = [
  [`set / system tls profile clab-profile key ${AES}`, `set / system tls profile clab-profile key ${P}`],
  [`set / system aaa authentication linuxadmin-user password ${YES}`, `set / system aaa authentication linuxadmin-user password ${P}`],
  [`set / system snmp access-group RO security-level no-auth-no-priv community-entry RO-Community community ${W}`, `set / system snmp access-group RO security-level no-auth-no-priv community-entry RO-Community community ${P}`],
  [`set / system aaa authentication user bob password ${V} superuser true`, `set / system aaa authentication user bob password ${P} superuser true`],
  [`set / system aaa server-group g server 192.0.2.1 tacacs secret-key ${W}`, `set / system aaa server-group g server 192.0.2.1 tacacs secret-key ${P}`],
  [`set / a b auth-password ${V} c cak ${V}2 d 1`, `set / a b auth-password ${P} c cak ${P} d 1`],   // two leaves on one line
  [`set / system thing key-value ${AES}`, `set / system thing key-value ${P}`],
  [`/configure system security snmp community "${W}" access-permissions r`, `/configure system security snmp community "${P}" access-permissions r`],
  [`/configure    system security user-params local-user user "admin" password "${V}!"`, `/configure    system security user-params local-user user "admin" password "${P}"`],
  [`the hash was ${YES}.`, `the hash was ${P}`], [`cipher ${AES}, seen`, `cipher ${P}, seen`],
  // sec-ops review F1, F4, F5
  [`set / system tls profile p key $aes1$Synth3ticSalt8=$${'Synth3ticKey'.repeat(400)}==`, `set / system tls profile p key ${P}`], [`"key": "$aes1$Synth3ticSalt8=$${'Synth3ticKey'.repeat(400)}=="`, `"key": "${P}"`],
  [`set / a description "old password " password "${V}"`, `set / a description "old password " password "${P}"`], ['set / a description "rotate key abc123 now"', null], [`set / a description "say \\"password\\" ${V}" password ${W}`, `set / a description "say \\"password\\" ${V}" password ${P}`],
  [`A:admin@srl1# set / system aaa authentication user bob password "${V}"`, `A:admin@srl1# set / system aaa authentication user bob password "${P}"`], [`A:admin@sros# /configure system security user-params local-user user "a" password "${V}"`, `A:admin@sros# /configure system security user-params local-user user "a" password "${P}"`],
  [`set system aaa authentication user bob password ${V}`, `set system aaa authentication user bob password ${P}`], [`/configure system security user-params local-user user "a" snmp authentication privacy-key "${W}"`, `/configure system security user-params local-user user "a" snmp authentication privacy-key "${P}"`],
  [`/configure system security snmp usm-community "${W}" group g`, `/configure system security snmp usm-community "${P}" group g`], [`/configure router ospf md5 "${V}"`, `/configure router ospf md5 "${P}"`], [`set / a password '${V} two'`, `set / a password '${P}'`],
  ['/configure system security user-params local-user user "a" public-keys rsa rsa-key 32 key-value "AAAAB3NzaC1yc2E1"', null],   // F3: a public key must stay comparable
  // kept
  ['/configure system security aaa local-profiles profile "default" entry 50 match "password"', null],
  ['set / system aaa authentication password aging 90', null], ['set / system aaa authentication admin-user password {{ .AdminPassword }}', null],
  ['set / system aaa authentication admin-user ssh-key [ "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5" ]', null], ['set / system authentication keychain k key 1', null],
  ['set / system snmp access-group SNMPv2-RO-Community security-level no-auth-no-priv', null], ['set / routing-policy community-set ALL member [ 65000:1 ]', null],
  ['set / network-instance default protocols bgp group PEERS export-policy [ EXPORT-LOOPBACKS ]', null], ['set / interface ethernet-1/1 description "key to srl2"', null],
  [`set / system tls profile p key ${P}`, null], ['set / acl acl-filter cpm type ipv4 entry 172 description "Accept incoming (NTP TLS) key establishment"', null],
  ['/etc/app password reset', null], ['price is $aes1$', null], ['set /p password=x', null],
];
for (const [l, want] of EXACT) { const r = plain(l); check(`exact: ${l.slice(0, 70)}`, r.redacted === (want ?? l) && r.redactedCount === (want === null ? 0 : (want.split(P).length - 1)), r.redacted); }
{ const t = EXACT.map((e) => e[0]).join('\n'); const a = plain(t); check('idempotent, line count kept', plain(a.redacted).redacted === a.redacted && a.redacted.split('\n').length === EXACT.length); check('deep equals plain', (redactSecretsDeep({ t }).value as { t: string }).t === a.redacted); }
for (const v of [AES, YES]) { const o = redactSerializedLeaf(`{"c":"${'x'.repeat(60)}\\nset / x key ${v}\\nnext: 1`).redacted; check('arm 2: the two value shapes', !o.includes('Synth3tic') && o.endsWith('\\nnext: 1'), o); }

// ── a multi-line quoted value is one statement ───────────────────────────────────────────────────────────────────────────────
const cert = (c: string) => `set / system tls profile p certificate "-----${'BEGIN'} CERTIFICATE-----\nMIID${c}\nxyz=\n-----END CERTIFICATE-----"`;
const cfg = (c: string, ip: string) => `set / interface lo0 admin-state enable\n${cert(c)}\nset / interface lo0 subinterface 0 ipv4 address ${ip}\n`;
{
  const st = configStatements(cfg('aaa', '10.0.0.1/32'));
  check('three statements, the certificate is one', st.length === 3 && st[1].text.includes('xyz='), JSON.stringify(st.map((s) => s.text.slice(0, 40))));
  const n = (a: string, b: string) => { const r = compareGitWithDevice(a, b); return r.state === 'compared' ? r.differencesTotal : r.state; };
  check('same file: compared, no difference', n(cfg('aaa', '10.0.0.1/32'), cfg('aaa', '10.0.0.1/32')) === 0);
  check('a changed line after the certificate is seen', n(cfg('aaa', '10.0.0.1/32'), cfg('aaa', '10.0.0.2/32')) === 1);
  check('a changed certificate is seen', n(cfg('aaa', '10.0.0.1/32'), cfg('bbb', '10.0.0.1/32')) === 1);
  const open = 'set / a description "open\nset / b 1\nset / c 2\n';
  check('an unbalanced quote never swallows the statements after it', configStatements(open).length === 3);
  check('…and a change after it is seen', n(open, open.replace('c 2', 'c 3')) === 1);
  check('Junos set lines with balanced quotes: unchanged', configStatements('set system host-name r1\nset interfaces lo0 description "a \\"b\\" c"\n').length === 2);
}
{ // sec-ops F2 / F3: a merge never hides a difference
  const n = (a: string, b: string) => { const r = compareGitWithDevice(a, b); return r.state === 'compared' ? r.differencesTotal : r.state; };
  check('F2: a re-wrapped value is a difference', n('set / a description "x\nfoo bar\nbaz"\n', 'set / a description "x\nfoo\nbar baz"\n') === 1);
  const a = 'route-map X\n set metric-type "a\ninterface Eth1\n  no switchport\n description 19" rack\n';
  check('F2: an indented set line (IOS route-map) never merges', configStatements(a).length === 5, String(configStatements(a).length));
  check('F2: a brace block is never merged', configStatements('set / a "x\ninterface {\n y "z\n}\n').length === 4);
  const pk = (v: string) => `/configure system x public-keys rsa rsa-key 32 key-value "${v}"\n`;
  check('F3: a changed SR OS public key is reported', n(pk('AAAAB3Nza1'), pk('AAAAB3NzaOTHER2')) === 1);
}
{ const big = 'set / a '.concat('password x '.repeat(90_000)); const t = Date.now(); plain(big); const ms = Date.now() - t; check(`timing: 1 MB of chained leaves (${ms} ms)`, ms < 3000);
  const q = 'set / a "\n'.repeat(100_000); const t2 = Date.now(); configStatements(q); const ms2 = Date.now() - t2; check(`timing: 100,000 open quotes (${ms2} ms)`, ms2 < 3000);
  const r = 'set / a "\n' + 'x\n'.repeat(400_000); const t3 = Date.now(); configStatements(r); check('timing: one open quote, a long file', Date.now() - t3 < 3000);
  for (const h of ['$aes1$', '$y$', '$aes1$AAAAAAAA', '$y$j9T$aaaaaaaa']) { const t4 = Date.now(); plain(h.repeat(Math.ceil(1e6 / h.length))); check(`timing: 1 MB of ${h} (${Date.now() - t4} ms)`, Date.now() - t4 < 3000); } }
console.log(`${failed === 0 ? '✅' : '❌'} R10 v15 Nokia one-line: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
