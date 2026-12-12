// The project the stub's real tsserver answers about (cookie av-ts=1); the test serves the same text as /api/file.
export const TS_PROJECT: Record<string, string> = {
  'tsconfig.json': '{"compilerOptions":{"strict":true,"noEmit":true}}',
  'server/src/session/compaction.ts':
    '/** How many turns a chat keeps. */\nexport const limit = 10;\n\nfunction double(n: number) {\n  return n * 2;\n}\n\nexport const twice = double(limit);\nexport const turns = [limit, twice];\n',
  'server/src/session/chatMentions.ts': 'export const mentions: number[] = [];\n',
};
