export type SetupKind = 'deploy' | 'mcp';

export function setupPrompt(kind: SetupKind, repo: string, mcpCommand: string) {
  if (kind === 'deploy')
    return `Set up deploys for ${repo}: add a .deploy/app.yaml that names the app and its environments.`;
  return `Help me add an MCP server: run \`${mcpCommand}\` with the right arguments, then check the list again.`;
}
