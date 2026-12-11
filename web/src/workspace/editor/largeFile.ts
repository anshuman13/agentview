const MAX_CHARS = 2_000_000;
const MAX_LINES = 50_000;

// VS Code's largeFileOptimizations: over 2 MB or 50k lines the editor turns off its per-update extras.
export function isLargeFile(text: string): boolean {
  if (text.length > MAX_CHARS) return true;
  let lines = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) if (++lines > MAX_LINES) return true;
  return false;
}
