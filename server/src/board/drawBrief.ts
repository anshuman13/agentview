import { APP_VIEW, DRAW_RULES, noteLine, versionPath, type DesignScreen } from '../../../shared/build/design.js';
import type { Ask } from './drawings.js';

// What the task's chat is asked. from: the version to start from, none for the first one.
export function sketchBrief(o: {
  task: { title: string; text: string };
  slug: string;
  screen: DesignScreen;
  version: number;
  from?: number;
  ask: Ask;
}) {
  const { task, slug, screen, version, from, ask } = o;
  const file = versionPath(slug, screen.id, version);
  const { notes, on } = ask;
  return [
    `Draw version ${version} of the sketch "${screen.name}" for the Board task "${task.title}".`,
    `Write it as one HTML file, ${file}, for ${APP_VIEW[screen.app]}.`,
    from
      ? `Start from ${versionPath(slug, screen.id, from)} and change only what I ask for. Everything else stays as it is.`
      : 'It is the first version. Draw it from the task below.',
    'Write only this file. Change no code, no spec, no other screen and no earlier version.',
    '',
    ...(ask.text ? [`${from ? 'What should change' : 'What it should show'}: ${ask.text}`] : []),
    ...(notes.length ? [`My notes on version ${on ?? from}:`, ...notes.map(noteLine)] : []),
    ...(from ? [] : ['', `The task: ${task.title}`, task.text]),
    '',
    'Rules for every design:',
    ...DRAW_RULES.map((r) => `- ${r}`),
    '',
    `Reply with one sentence on what ${from ? 'changed' : 'it shows'}, then stop. If you cannot draw it, say why and write no file.`,
  ].join('\n');
}
