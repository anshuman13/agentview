import type { FinalCheck } from '../../../../shared/protocol.js';

export const MAX_FIXES = 3;

const FIX = 'Fix from the final check:';

export const fixText = (problem: string) => `${FIX} ${problem}`;

export const REVIEW_RULE =
  'Commits that belong to other work are not yours to review. Look for bugs, security problems, missed edge cases, broken existing behaviour and requirements that are not met. Skip style and naming, check each problem against the code, and drop what you cannot confirm.';

// The tasks a check asks for: the failed command first, then the serious findings, at most MAX_FIXES.
export function withFixes(
  result: FinalCheck['result'],
  findings: FinalCheck['findings'],
  command = '',
): { check: FinalCheck; tasks: string[] } {
  const tasks = result === 'failed' ? [`${FIX} \`${command}\` fails`] : [];
  const kept = findings.map((f) => {
    if (!f.serious || tasks.length >= MAX_FIXES) return f;
    const task = fixText(f.text);
    tasks.push(task);
    return { ...f, task };
  });
  return { check: { result, findings: kept, fixes: tasks.length }, tasks };
}
