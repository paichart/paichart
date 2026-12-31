/**
 * How to connect an AI assistant to this install (owner, 2026-12-31). Claude Code with an API key is the way in: it works on every install, and so does Codex
 * (a fixed header in its settings file, learn.chatgpt.com/docs/extend/mcp, read 2026-12-31). The others sign the person in (OAuth), which most installs have not set up, so they are secondary. For those we give the address and the maker's own guide, never a list
 * of clicks: the menus change faster than this file, and OpenAI's own pages disagreed with each other when checked.
 */
export const INSTALL_VIDEO = 'https://youtu.be/ytUNK9_xPwQ';
export const KEY_DAYS = 90;

/** What to say to Claude Code. "For all my projects" matters: without it the connection is saved for one folder only. */
export const claudeCodeRequest = (url: string, key: string) => `Please connect me to pAIchart at ${url} using HTTP transport and this API key, and save it for all my projects: ${key}`;

/** An assistant that runs in its maker's cloud can only reach an address on the public internet, on the standard https port. */
export function isPublicHttps(url: string): boolean {
  try { const u = new URL(url); return u.protocol === 'https:' && (u.port === '' || u.port === '443') && u.hostname.includes('.') && !/^(\d{1,3}\.){3}\d{1,3}$|\.(local|lan|internal)$/.test(u.hostname); } catch { return false; }
}

/** The lines for Codex's settings file. The Codex app, the terminal and the editor extension share it. */
export const codexSettings = (url: string, key: string) => `[mcp_servers.paichart]\nurl = "${url}"\nhttp_headers = { "X-API-Key" = "${key}" }`;
export const CODEX_STEPS = ['Create your key and copy the lines.', 'Add them at the end of ~/.codex/config.toml, and save it.', 'Restart Codex and type /mcp. pAIchart should be listed.'];
export const KEY_NOTE = 'The key is for Claude Code and Codex. Do not use it with Claude Desktop: that app signs you in instead (see below).';
export const CLAUDE_CODE_STEPS = ['Create your key, copy the sentence, and paste it into Claude Code.', 'When it says it is done, type /exit, then start it again with: claude -c', 'Type /mcp. pAIchart should be listed as connected.'];

export interface OtherAssistant { name: string; signIn: 'GitHub' | 'Microsoft'; cloud: boolean; guide: string; /** What the owner saw on a named day, where the maker's guide does not show it. */ seen?: string }
/** `cloud`: it connects from its maker's servers, so it cannot reach a private address. Links checked 2026-12-31. */
export const OTHER_ASSISTANTS: OtherAssistant[] = [
  { name: 'Claude Desktop and claude.ai', signIn: 'GitHub', cloud: true, guide: 'https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp' },
  { name: 'ChatGPT', signIn: 'Microsoft', cloud: true, guide: 'https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt', seen: 'On 31 December 2026 the way was: Settings, Plugins, Browse Directory, Add, Create plugin.' },
  { name: 'Gemini CLI', signIn: 'GitHub', cloud: false, guide: 'https://geminicli.com/docs/tools/mcp-server/' },
];
export const OAUTH_GUIDE = 'https://github.com/paichart/paichart/blob/main/docs/OAUTH-SETUP.md';

/** A setting is there only when it has a value of its own: `.env.example` ships names such as "your-azure-app-client-id". */
export const isSet = (value: string | undefined): boolean => !!value && !/^your-/i.test(value.trim());

/** Why an assistant cannot be used on this install, or null when it can. */
export function whyNot(a: OtherAssistant, url: string, signIn: { github: boolean; microsoft: boolean }): string | null {
  if (!(a.signIn === 'GitHub' ? signIn.github : signIn.microsoft)) return `${a.signIn} sign-in is not set up on this install`;
  if (a.cloud && !isPublicHttps(url)) return 'it connects from the cloud, and this address is private';
  return null;
}

export const SIGN_IN_NOTE = 'ChatGPT signs you in with Microsoft, the others with GitHub. An account opens with one sign-in method, so using both gives you two accounts, with two email addresses.';

export const questions = (example: string | null): string[] => [
  'Which pAIchart projects can I see?',
  example ? `In pAIchart, explain the change package from the project "${example}" in plain words: what changes, how to undo it, and what was not tested.` : 'In pAIchart, explain the change package from my latest released run in plain words: what changes, how to undo it, and what was not tested.',
  'In pAIchart, which runs were not released, and why?',
  'Which pAIchart approvals are waiting for me?',
  'Help me write a pAIchart program for this change. Ask me about anything that is missing: <paste your ticket or describe the change>',
];

/** The two agents that come with the public repository. They run in Claude Code, in the person's own terminal, not in pAIchart. */
export const HELPERS = [
  { name: 'paichart-spec-writer', does: 'Turns a ticket or an idea into the two files a program needs: what must happen, and which systems are involved.',
    how: ['It reads your ticket, and shows what it answers and what is missing.', 'It asks about the gaps, a few at a time. You decide; it never fills one in for you.', 'It copies the shape of an example that has already released, never its content.', 'It writes both files, runs a check on them and reads you the warnings.', 'It stops there. It never starts a run.'],
    ask: 'Use the paichart-spec-writer agent to turn this change into a program: <paste your ticket or describe the change>' },
  { name: 'paichart-operator', does: 'Runs a program with you, from the start to a change package you can apply.',
    how: ['It says what it is about to start and roughly what it costs, then waits for your yes.', 'At each approval it reads what was produced, tells you what to check, and asks. It never approves for you.', 'It explains the result: what is proven, what an agent judged, and what was not tested.', 'If a run stops, it finds out why and says what would fix it.', 'It never applies a change. You do.'],
    ask: 'Use the paichart-operator agent to run my first program' },
] as const;
export const GET_HELPERS = 'Please get the two pAIchart helper agents: clone https://github.com/paichart/paichart into ~/paichart if it is not there yet, then copy .claude/agents/paichart-operator.md and .claude/agents/paichart-spec-writer.md from it into ~/.claude/agents/, so that I can use them in any folder.';
