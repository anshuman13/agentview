import { diagramChanges, hasDiagramChanges } from '../../../../shared/diagram';

export const diagramKey = (src: string, theme: string) => `${theme}\n${src}`;

export const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).trim().split('\n')[0];

// Send to chat needs a real change: a flowchart by its steps and links, any other diagram by its text.
export function diagramEdited(before: string, after: string) {
  if (before.trim() === after.trim() || !after.trim()) return false;
  const c = diagramChanges(before, after);
  return c ? hasDiagramChanges(c) : true;
}
