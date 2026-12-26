import path from 'node:path';
import { plural } from '../../../../shared/util.js';
import type { Body } from './actionArgs.js';
import { git, LITERAL } from './gitExec.js';

// A line of seven = alone is left out: Markdown underlines a heading that way.
const MARK = /^([<>]{7}(\s|$)|\|{7} )/;
const HUNK = /^@@ -\S+ \+(\d+)/;
const DIFF = ['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];

// The first added line in a diff without context that is a mark of a conflict.
function markedLine(diff: string) {
  let at = 0;
  for (const l of diff.split('\n')) {
    const hunk = HUNK.exec(l);
    if (hunk) at = Number(hunk[1]);
    else if (at && l.startsWith('+')) {
      if (MARK.test(l.slice(1))) return at;
      at++;
    }
  }
  return undefined;
}

// shared: conflict-marks.json, which both apps read the file and the line from.
export const marksText = (file: string, line: number, others: number) =>
  `${file} still has the marks of a conflict on line ${line}${others ? `, and ${plural(others, 'other file')} too` : ''}`;

// Refuses what is staged when the commit would add a mark of a conflict. Lines that were there before do not count, and
// `force` is the user's yes to a text that only looks like one.
export async function refuseMarks(cwd: string, body: Body) {
  if (body.force === true) return;
  const [root = '', prefix = ''] = (await git(cwd, ['rev-parse', '--show-toplevel', '--show-prefix'])).split('\n');
  const names = await git(root, [...DIFF, '--name-only', '-z', '-G^(<{7}|>{7}|[|]{7} )']);
  const found: { file: string; line: number }[] = [];
  for (const name of names.split('\0').filter(Boolean)) {
    const line = markedLine(await git(root, [...DIFF, '-U0', '--', name], [0], LITERAL));
    if (line) found.push({ file: path.relative(prefix, name), line });
  }
  if (found.length) throw new Error(marksText(found[0].file, found[0].line, found.length - 1));
}
