// The one question a permission is asked with, in chats, builds, lists, notifications and Mordin. The server sends it as the
// request's title. shared/fixtures/ask-words.json also holds the buttons of each place, which the apps check.
export const askQuestion = (input: Record<string, unknown>) =>
  typeof input.command === 'string' ? 'Can it run this command?' : 'Can it do this?';
