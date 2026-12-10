/**
 * pAIchart's public identity — the ONE source for what the AI-discovery surfaces say.
 *
 * Rendered into:
 *   - public/.well-known/mcp.json   (MCP Server Card)        — by scripts/render-discovery-files.ts
 *   - public/llms.txt               (LLMs.txt)               — by scripts/render-discovery-files.ts
 *   - app/api/mcp/discover/route.ts (`hub` + `access` blocks of the public discovery JSON)
 *   - lib/mcp/server/resources/hub-resources.js (`links` of mcp://hub/security)
 * `npm run test:discovery-files` fails when a static file differs from what this module renders.
 *
 * Rules (owner + architectural/hub/harness review, 2026-12-09):
 *   - Programs first; the hub is the open, read-only layer programs and AI clients use.
 *   - No service names, no counts, no prompt lists beyond entry points: they go stale. The live
 *     catalogue is /api/mcp/discover; the live guide list is list_prompts.
 *   - Facts, not verdicts (Protocol 10): no scores, no "secure"/"verified".
 *   - No A2A card: pAIchart does not use A2A.
 *
 * No imports: the caller passes its base URL, so this file is safe for the Edge bundle, ts-node and
 * the render script alike.
 */

export const NAME = 'pAIchart';

export const DESCRIPTION =
  'pAIchart turns a short requirements file describing an infrastructure change into a program: a dependency ' +
  'graph of specialist AI agents that read your current configuration, write the change as exact edits and ' +
  'review it, with a person approving at each gate. The output is a reviewed change package with verification ' +
  'commands and a rollback; pAIchart never applies a change. Use cases cover network devices, Kubernetes, ' +
  'Terraform and observability stacks (Prometheus, OpenTelemetry), plus threat detection and incident response. ' +
  'Programs reach your systems read-only through an open MCP hub, which any MCP client can also use directly: ' +
  'register any MCP service, discover services by capability, call them as the signed-in user and chain them ' +
  'into workflows.';

export const PROGRAM_DOMAINS = [
  'network devices',
  'Kubernetes (GitOps)',
  'Terraform',
  'observability (Prometheus, OpenTelemetry)',
  'threat detection',
  'incident response',
];

export const PROGRAM_FACTS = [
  'pAIchart never applies a change; your team applies the package.',
  'Gates wait for a person (on the plan, on a value, on a change); agents cannot release a gate.',
  'Systems are reached read-only, through MCP services you run, as the signed-in user.',
  'A program is releasable only when every leg is approved, the platform arithmetic checks find no violation, ' +
    'every declared source was read and the integration review approved. The confidence score is recorded, not used.',
];

export const SECURITY_USE_CASES =
  'Threat detection and incident response: report pipelines gather facts from security services you register ' +
  '(for example firewall events and IP reputation) into a reviewed triage report with suggested actions; a person ' +
  'decides, and pAIchart takes no response action itself.';

export const TOOLS = [
  'services — discover, call and health-check registered services; run sequential, parallel or conditional workflows',
  'registry — register, update, delete and inspect your own services',
  'project — read projects, phases and tasks',
  'perform — create and update tasks; launch agents, pipelines and programs; release approval gates',
  'analytics — recommendations and team performance',
  'search — search your projects, tasks, agent runs and templates',
  'fetch — retrieve one record by a search result ID',
  'template — browse agent templates',
  'list_prompts — list the built-in guides',
  'prompt_command — run a built-in guide',
];

export const PROMPTS = {
  start: 'HOWTO-get-started',
  programs: ['HOWTO-use-program-harness', 'HOWTO-use-pipeline-harness'],
  hub: ['HOWTO-register-service', 'HOWTO-use-workflows'],
};

export const OAUTH_PROVIDERS = ['github', 'google', 'microsoft'];

export const REPO = 'https://github.com/paichart/paichart';
export const EXAMPLES = 'https://github.com/paichart/paichart-configs/tree/main/usecases';
export const DOCS = `${REPO}/blob/main/docs/README.md`;
export const PROGRAM_DOCS = `${REPO}/blob/main/docs/PROGRAMS.md`;

export function links(base: string) {
  return {
    mcp: `${base}/mcp`,
    protectedResourceMetadata: `${base}/.well-known/oauth-protected-resource`,
    authorizationServerMetadata: `${base}/.well-known/oauth-authorization-server`,
    jwks: `${base}/api/auth/jwks`,
    llmsTxt: `${base}/llms.txt`,
    mcpServerCard: `${base}/.well-known/mcp.json`,
    publicDiscovery: `${base}/api/mcp/discover`,
  };
}

/** public/.well-known/mcp.json */
export function renderServerCard(base: string) {
  const l = links(base);
  return {
    serverInfo: { name: NAME, description: DESCRIPTION, homepage: base, repository: REPO },
    transport: { type: 'streamable-http', url: l.mcp },
    capabilities: { tools: true, resources: true, prompts: true },
    authentication: {
      required: true,
      type: 'oauth2',
      protectedResourceMetadata: l.protectedResourceMetadata,
      authorizationServerMetadata: l.authorizationServerMetadata,
      dynamicClientRegistration: true,
      pkce: 'S256',
      identityProviders: OAUTH_PROVIDERS,
      bearer: 'RS256 JWT or personal API key in the Authorization header',
      jwks: l.jwks,
    },
    programs: {
      description:
        'Agent dependency graphs that turn a requirements file into a reviewed change package that is never applied by pAIchart.',
      useCases: PROGRAM_DOMAINS,
      securityUseCases: SECURITY_USE_CASES,
      launch: {
        tool: 'perform',
        actions: ['task.create (type PIPELINE)', 'agent.execute'],
        prompts: PROMPTS.programs,
      },
      facts: PROGRAM_FACTS,
      examples: EXAMPLES,
      docs: PROGRAM_DOCS,
    },
    tools: { list: TOOLS, listWith: 'tools/list (after sign-in)' },
    prompts: { start: PROMPTS.start, listWith: 'list_prompts', examples: [...PROMPTS.hub, ...PROMPTS.programs] },
    resources: { prefix: 'mcp://hub/', listWith: 'resources/list' },
    serviceCatalog: { public: l.publicDiscovery, authenticated: 'services(action: "discover")' },
    links: { hub: l.mcp, jwks: l.jwks, llmsTxt: l.llmsTxt, docs: DOCS },
  };
}

/** public/llms.txt */
export function renderLlmsTxt(base: string) {
  const l = links(base);
  const bullets = (xs: string[]) => xs.map((x) => `- ${x}`).join('\n');
  return `# ${NAME}

> ${DESCRIPTION}

## Programs: agent dependency graphs
A program is one change, worked by several pipelines called legs. Each leg is four agents in a row: read the current
state, design the change, write it as exact edits, review it. Value legs work out a value other legs need (for example a
free address range) and change nothing; change legs write a change package. A planning agent draws the graph and a
shared contract from your requirements, and a final review checks every leg against that contract.

Use cases:
${bullets(PROGRAM_DOMAINS)}

${SECURITY_USE_CASES}

Facts:
${bullets(PROGRAM_FACTS)}

Launch from any MCP client: \`perform(action: "task.create", type: "PIPELINE", ...)\` then \`perform(action: "agent.execute")\`.
Guides: ${PROMPTS.programs.map((p) => `\`/prompt ${p}\``).join(', ')}.
- [Programs](${PROGRAM_DOCS}): how programs, legs and gates work
- [Example programs](${EXAMPLES}): released specs to run or copy

## The MCP hub
- Register any MCP service (\`registry\`), find services by what they do (\`services\` discover), call them and chain them into sequential, parallel or conditional workflows.
- Every call runs as the signed-in user; pAIchart stores no device, cluster or cloud credentials.
- Live service catalogue: ${l.publicDiscovery} (public services; signed-in users see more with \`services(action: "discover")\`).

## Connect
- MCP endpoint: ${l.mcp} (Streamable HTTP). An unauthenticated request returns 401 with the protected-resource metadata.
- OAuth 2.1 with PKCE and dynamic client registration; sign in with GitHub, Google or Microsoft: ${l.authorizationServerMetadata}
- JWKS for pAIchart-issued tokens: ${l.jwks}
- Then run \`/prompt ${PROMPTS.start}\`, or \`list_prompts\` for every guide.

## Docs
- [Source and documentation](${REPO})
- [All documentation](${DOCS})
- [MCP Server Card](${l.mcpServerCard})
`;
}
