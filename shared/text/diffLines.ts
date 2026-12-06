// Unified diff text (git diff, patch files) and the kind of each of its lines, shared by web (codeHighlight.tsx) and
// Android (DiffText.kt).
export type DiffKind = 'add' | 'del' | 'meta' | 'plain';

const META = /^(diff |index |@@|new file|deleted file|similarity |rename |old mode|new mode|Binary files)/;

export function isUnifiedDiff(text: string): boolean {
  const lines = text.trimStart().split('\n', 2);
  return /^(diff --git |@@ )/.test(lines[0]) || (lines[0].startsWith('--- ') && (lines[1] ?? '').startsWith('+++ '));
}

export function diffKinds(text: string): DiffKind[] {
  const lines = text.split('\n');
  return lines.map((l, i) => {
    if (META.test(l)) return 'meta';
    if (l.startsWith('--- ') && (lines[i + 1] ?? '').startsWith('+++ ')) return 'meta';
    if (l.startsWith('+++ ') && (lines[i - 1] ?? '').startsWith('--- ')) return 'meta';
    if (l.startsWith('+')) return 'add';
    if (l.startsWith('-')) return 'del';
    return 'plain';
  });
}
