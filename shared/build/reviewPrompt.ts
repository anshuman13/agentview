export const reviewPrompt = (target: 'local' | number) =>
  [
    target === 'local'
      ? 'Review the uncommitted changes in this working tree: read git diff HEAD and any untracked files.'
      : `Review pull request #${target}: read gh pr diff ${target} and the files it changes.`,
    'Look for bugs, security problems, missed edge cases and changes that break existing behaviour. Skip style and naming.',
    'Check each problem against the code before you report it, and drop what you cannot confirm.',
    'When done, call mcp__agentview__report_findings once with one entry per problem: the file, the line, a one-sentence summary, how it fails, and its weight, the most serious first. Pass an empty list when there is nothing to report.',
  ].join(' ');
