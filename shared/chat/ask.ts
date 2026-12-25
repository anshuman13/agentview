// The one question a permission is asked with, in chats, builds, lists, notifications and Mordin. The server sends it as the
// request's title. shared/fixtures/ask-words.json also holds the buttons of each place, which the apps check.
export function askQuestion(input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return 'Can it run this command?';
  const several = Array.isArray(input.edits);
  const edits = several ? (input.edits as Record<string, unknown>[]) : [input];
  const writes = (e: Record<string, unknown>) => typeof (e?.new_string ?? e?.content) === 'string';
  const paths = new Set(edits.filter(writes).map((e) => e.file_path ?? input.file_path));
  paths.delete(undefined);
  if (!paths.size) return 'Can it do this?';
  return paths.size > 1 ? 'Can it change these files?' : 'Can it change this file?';
}
