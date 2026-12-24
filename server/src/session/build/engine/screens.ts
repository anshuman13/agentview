import { rmSync } from 'node:fs';
import path from 'node:path';
import {
  builtFile,
  DESIGN_THEMES,
  designDir,
  type ComparedScreen,
  type ComparePicture,
} from '../../../../../shared/build/design.js';
import type { StepReport } from '../../../agent/types.js';
import { onDisk } from '../../../workspace/mekk.js';
import { keepBuilt, readState } from '../design/designFiles.js';
import type { EngineBuild } from './runner.js';
import type { EngineScreen } from './types.js';
import { folderOf, treeOf } from './trees.js';

// The screens of a design, each with the version you approved and the tasks that change it.
export function designScreens(home: string, design?: string, tasks: { n: number; screens: string[] }[] = []) {
  const state = design ? readState(home, design) : null;
  return state?.list.screens.map(({ id, name, app, change, why }): EngineScreen => {
    const version = state.approved[id];
    const drawn = state.versions.find((v) => v.screen === id && v.version === version)?.states;
    return {
      id,
      name,
      app,
      change,
      why,
      ...(version && { version }),
      states: drawn?.length ? drawn : ['filled'],
      tasks: tasks.flatMap((t) => (t.screens.some((s) => s.toLowerCase() === name.toLowerCase()) ? [t.n] : [])),
    };
  });
}

// The real pictures an agent hands in. They are copied into the design's `built` folder, where the apps read them, so an
// agent's own file can change or go.

// Where the agent of this task or step saves its pictures. Outside git, and nobody else's.
export const shotsDir = (b: EngineBuild, n: number) =>
  path.join(onDisk(path.join(b.home, designDir(b.design ?? ''))), 'shots', `${b.id.slice(0, 4)}-${n}`);

export const dropShots = (b: EngineBuild, n: number) =>
  b.design && rmSync(shotsDir(b, n), { recursive: true, force: true });

export const screensOf = (b: EngineBuild, task: number) =>
  (b.build.screens ?? []).filter((s) => s.tasks.includes(task));

function keep(b: EngineBuild, n: number, screen: string, pictures: ComparePicture[]) {
  const folders = [folderOf(b, n), treeOf(b, n)?.dir ?? b.cwd, b.cwd, b.home];
  const bad: string[] = [];
  const kept = pictures.flatMap(({ state, theme, file }): ComparePicture[] => {
    const name = builtFile(screen, state, theme);
    if (keepBuilt(b.home, b.design ?? '', path.resolve(folderOf(b, n), file), folders, name))
      return [{ state, theme, file: name }];
    bad.push(file);
    return [];
  });
  return { kept, bad };
}

const NO_PICTURE = (files: string[]) =>
  `Not taken: ${files.join(', ')} is no PNG inside the project, or it does not exist. Save it in the folder you were given and call this again.`;

// What the agent is told when the pictures cannot be used, or the pictures.
export function takeShot(b: EngineBuild, n: number, r: { screen: string; pictures: ComparePicture[] }) {
  const screens = b.build.screens ?? [];
  const said = r.screen.trim().toLowerCase();
  const s = screens.find((x) => x.id === said || x.name.toLowerCase() === said);
  if (!s) return `This build has no screen "${r.screen}". It has: ${screens.map((x) => x.name).join(', ') || 'none'}.`;
  const { kept, bad } = keep(b, n, s.id, r.pictures);
  return bad.length ? NO_PICTURE(bad) : { screen: s.id, pictures: kept };
}

export function takeCompared(b: EngineBuild, n: number, r: Extract<StepReport, { kind: 'compare' }>) {
  const due = b.build.steps?.find((t) => t.n === n)?.due ?? [];
  const wrong: string[] = [];
  const screens = due.flatMap((id): ComparedScreen[] => {
    const s = b.build.screens?.find((x) => x.id === id);
    const got = r.screens.find((x) => x.id === id);
    if (!s || !got) {
      wrong.push(`${id} has no entry`);
      return [];
    }
    const { kept, bad } = keep(b, n, id, got.pictures);
    if (bad.length) wrong.push(NO_PICTURE(bad));
    const shots = s.states.flatMap((state) => DESIGN_THEMES.map((theme) => ({ state, theme })));
    const missing = shots.filter((x) => !kept.some((k) => k.state === x.state && k.theme === x.theme));
    const problem = got.problem?.trim();
    if (missing.length && !problem && !bad.length)
      wrong.push(
        `${id} has no picture of ${missing.map((m) => `${m.state} in ${m.theme}`).join(', ')}: take it, or say in "problem" why not`,
      );
    return [
      {
        id,
        pictures: kept,
        differences: s.version ? got.differences : [],
        ...(missing.length && problem && { problem }),
      },
    ];
  });
  return wrong.length
    ? `Not finished yet. ${wrong.join('. ')}. Then call compare_done again with every screen.`
    : screens;
}
