import { useId } from 'react';

// Joins the ids that describe a control, skipping empty ones; undefined when none, so the attribute is left out.
export const describedBy = (...ids: (string | false | null | undefined)[]) =>
  ids.filter(Boolean).join(' ') || undefined;

// Ids for a field's control, hint and error, and the aria-describedby that wires the shown ones.
export function useFieldIds({ hint, error }: { hint?: boolean; error?: boolean } = {}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return { id, hintId, errorId, describedBy: describedBy(hint && hintId, error && errorId) };
}
