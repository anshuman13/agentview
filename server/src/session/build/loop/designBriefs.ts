import {
  APP_VIEW,
  COMPARE_FILE,
  type CompareDifference,
  type ComparePicture,
  type ComparedScreen,
  type Comparison,
  DESIGN_DIR,
  DESIGN_STATES,
  DESIGN_THEMES,
  DIFFERENCE_RULE,
  DRAW_RULES,
  type DesignPath,
  type DesignScreen,
  type DesignState,
  type DrawAsk,
  SCREENS_FILE,
  type ScreenList,
  type ScreenVersion,
  builtDir,
  builtFile,
  comparePath,
  designDir,
  noteLine,
  readScreen,
  screenRef,
  screensPath,
  versionPath,
} from '../../../../../shared/build/design.js';
import { Broken, KEBAB, fields, items, kebab, oneOf, read, unique, words } from '../../../../../shared/build/fields.js';

// While the turn of Compare runs.
export const COMPARING = 'Comparing the built screens';

// Said once in the chat when a build goes straight to its spec.
export const NO_DESIGN: Record<Exclude<DesignPath, 'design'>, string> = {
  picture: 'No design step: only small changes',
  none: 'No design step: no screen changes',
};

export function designPath(screens: Pick<DesignScreen, 'change'>[]): DesignPath {
  if (!screens.length) return 'none';
  return screens.every((s) => s.change === 'small') ? 'picture' : 'design';
}

const SCREENS_PATH = new RegExp(`(?:^|/)\\.(?:mekk|agentview)/designs/(${KEBAB})/screens\\.json$`);

// The slug of a screens.json the agent wrote, null for any other file.
export const screensSlug = (path: string) => SCREENS_PATH.exec(path)?.[1] ?? null;

function percent(value: unknown, where: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Broken(`${where} is not a number`);
  return Math.min(100, Math.max(0, value));
}

// The list of screens, or what is wrong with it. A broken list never reads as an empty one.
export function parseScreens(text: string): { list: ScreenList } | { problem: string } {
  const got = read(text, SCREENS_FILE, (top): ScreenList => {
    const title = words(top.title, 'title');
    const screens = items(top.screens, 'screens').map((s, i) => readScreen(s, `screens[${i}]`));
    unique(
      screens.map((s) => s.id),
      'screens have the id',
    );
    unique(
      screens.map((s) => s.name.toLowerCase()),
      'screens have the name',
    );
    return { title, screens };
  });
  return 'value' in got ? { list: got.value } : got;
}

function picture(value: unknown, at: string): ComparePicture {
  const p = fields(value, at);
  // Only the name counts: pictures are read from the built folder and nowhere else.
  const file = words(p.file, `${at}.file`).split(/[/\\]/).at(-1) ?? '';
  if (!/^[\w-][\w.-]*\.png$/i.test(file)) throw new Broken(`${at}.file is not a PNG picture`);
  return {
    state: oneOf(p.state, DESIGN_STATES, `${at}.state`),
    theme: oneOf(p.theme, DESIGN_THEMES, `${at}.theme`),
    file,
  };
}

function difference(value: unknown, at: string): CompareDifference {
  const d = fields(value, at);
  return {
    state: oneOf(d.state, DESIGN_STATES, `${at}.state`),
    x: percent(d.x, `${at}.x`),
    y: percent(d.y, `${at}.y`),
    text: words(d.text, `${at}.text`),
  };
}

function compared(value: unknown, i: number): ComparedScreen {
  const at = `screens[${i}]`;
  const s = fields(value, at);
  const pictures = items(s.pictures ?? [], `${at}.pictures`).map((p, n) => picture(p, `${at}.pictures[${n}]`));
  const differences = items(s.differences ?? [], `${at}.differences`).map((d, n) =>
    difference(d, `${at}.differences[${n}]`),
  );
  const said = typeof s.problem === 'string' ? s.problem.trim() : '';
  const problem = said || (pictures.length ? '' : 'No picture was taken, and no reason was given');
  return { id: kebab(s.id, `${at}.id`), pictures, differences, ...(problem && { problem }) };
}

export function parseCompare(text: string): { comparison: Comparison } | { problem: string } {
  const got = read(text, COMPARE_FILE, (top): Comparison => {
    const screens = items(top.screens, 'screens').map(compared);
    unique(
      screens.map((s) => s.id),
      'screens have the id',
    );
    return { screens };
  });
  return 'value' in got ? { comparison: got.value } : got;
}

const LIST_FORMAT =
  '{ "title": string, "screens": [{ "id": kebab-case, "name": string, "app": "desktop" | "phone", "change": "new" | "layout" | "small", "why": string, "reference"?: { "name": string, "image": path } }] }';

// The first thing a build does. buildStartPrompt puts it before the spec instructions.
export const LIST_SCREENS = `First list the screens this request changes. Write ${DESIGN_DIR}/<slug>/${SCREENS_FILE}, with <slug> a short kebab-case name for the request that the spec gets too, as ${LIST_FORMAT}. "title" is a few words for the whole change. Name each screen as the app shows it, without commas, and give no two screens the same name or id. A screen that changes in both apps is listed once per app. "change" is "new" for a page, dialog or panel that does not exist, "layout" when parts of an existing one are moved, added or removed, and "small" when the layout stays: a label, an icon, a colour, one more row. When you are unsure, take the larger change. "why" says in a few words what changes there. "reference" names an existing screen it should look like, with the path of a picture of it inside this project: copy one from elsewhere into the same folder. Leave it out when there is none. When no screen changes, "screens" is an empty list.`;

export const LIST_THEN =
  'When any screen is "new" or "layout", stop after the list: write no spec and draw nothing, because the design comes first. Otherwise go on in this turn and write the spec as follows.';

// Sent once when the list is missing or broken.
export const relistBrief = (problem: string) =>
  `The list of screens cannot be used: ${problem}. ${LIST_SCREENS} Write only this file now and stop: no spec, no design and no code.`;

const NO_CODE = 'Change no code and write no spec.';

const KEEP_VERSIONS = 'Never edit or delete an earlier version.';

// from: the version it goes on from, none for a first one.
export type Drawing = ScreenVersion & { from?: number };

// The version a message is about. next: the number a complete redesign of it gets.
type VersionChange = ScreenVersion & { next: number };

const about = ({ screen: s, version }: ScreenVersion, slug: string) =>
  `- ${versionPath(slug, s.id, version)}: ${s.name}, for ${APP_VIEW[s.app]}.`;

const changeLine = (slug: string, c: VersionChange) =>
  `${about(c, slug)} A complete redesign goes in ${versionPath(slug, c.screen.id, c.next)}.`;

const MESSAGE_RULES = [
  'First decide what my message is:',
  '- A question, or a word to go on such as "go with the spec": answer it in one or two sentences and change no file. I approve the screens in the app, and the spec starts by itself after the last one.',
  '- A change: edit the file named above in place, also for a large change, and say what changed in its design-summary. When I name nothing to change, improve what is weakest. Change another screen only when I ask for it, in the file of its newest version. Delete no version.',
  '- Only when I ask for a complete redesign: write the new file named above and leave the old one as it is.',
];

function drawingLine(slug: string, { screen: s, version, from }: Drawing) {
  const reference = s.reference
    ? ` It should look like ${s.reference.name}: look at the picture ${s.reference.image} first.`
    : '';
  const before = from ? ` Start from ${versionPath(slug, s.id, from)}.` : '';
  return `${about({ screen: s, version }, slug)} What changes: ${s.why.replace(/[.\s]+$/, '')}.${before}${reference}`;
}

// The second round of a build that waits for nobody.
export const CHECK_YOURSELF =
  'Nobody looks at this design before the build, so check it yourself. Compare the last version with its reference and with every rule below, then write the next version with its weakest points fixed.';

export function drawBrief(o: {
  slug: string;
  request: string;
  drawings: Drawing[];
  changes?: VersionChange[];
  ask?: DrawAsk;
}) {
  const { drawings, changes = [] } = o;
  const one = drawings.length + changes.length === 1;
  const ask = o.ask && [
    ...(o.ask.text.trim() ? [`My message: ${o.ask.text.trim()}`] : []),
    ...(o.ask.notes.length ? ['My notes on the design:', ...o.ask.notes.map(noteLine)] : []),
    ...(changes.length ? MESSAGE_RULES : ['If I only ask a question, answer it and write no version.']),
  ];
  return [
    'Build run, design step for the request below.',
    ...(changes.length ? ['My message is about:', ...changes.map((c) => changeLine(o.slug, c))] : []),
    ...(drawings.length
      ? [`Write ${drawings.length === 1 ? 'this version of the screen as one HTML file' : 'one HTML file per screen'}:`]
      : []),
    ...drawings.map((d) => drawingLine(o.slug, d)),
    '',
    ...(ask ? [...ask, ''] : []),
    'Rules for every design:',
    ...[...DRAW_RULES, NO_CODE, ...(changes.length ? [] : [KEEP_VERSIONS])].map((r) => `- ${r}`),
    '',
    `Reply with one or two sentences on what ${one ? 'it shows' : 'they show'}, then stop: I look at the design before the spec is written.`,
    '',
    `Request: ${o.request}`,
  ].join('\n');
}

// Goes with the spec instructions once every screen that needs a design has an approved version.
export const approvedDesign = (slug: string, approved: ScreenVersion[]) =>
  [
    'The design is approved. Read these files first and write the spec from them, so that what is built looks and works as they show in every state and both themes:',
    ...approved.map(({ screen: s, version }) => `- ${s.name}: ${versionPath(slug, s.id, version)}`),
    '',
    `Name the spec .mekk/specs/${slug}.md. After its "Final check:" line write the line "Design: ${designDir(slug)}". A task that changes a screen names it in its "Screens:" line with the approved version, exactly as "Screens: <name> (design v<N>)", with commas between several: ${approved.map((a) => screenRef(a)).join(', ')}. A screen of ${screensPath(slug)} without a design is named as "<name> (small)". A screen that is not on that list is not part of this build.`,
  ].join('\n');

const COMPARE_FORMAT =
  '{ "screens": [{ "id": string, "pictures": [{ "state": string, "theme": "light" | "dark", "file": string }], "differences": [{ "state": string, "x": number, "y": number, "text": string }], "problem"?: string }] }';

// Sent in a fresh context that built none of the screens. states: those the approved version has. A screen without a
// version has no design, and only gets its pictures.
export type CompareScreen = {
  screen: DesignScreen;
  version?: number;
  states: DesignState[];
};

export function compareBrief(slug: string, screens: CompareScreen[]) {
  const [first] = screens;
  const example = first ? ` such as ${builtFile(first.screen.id, 'filled', 'light')}` : '';
  return [
    'Build run: the screens are built. Compare each one with its approved design. You did not build them, so trust only what you see. Change no code, no design, no spec and no notes.',
    ...screens.map(
      ({ screen: s, version, states }) =>
        `- ${s.name} (id ${s.id}, ${APP_VIEW[s.app]}): ${version ? versionPath(slug, s.id, version) : 'no design'}, states ${states.join(', ')}`,
    ),
    ...(screens.some((s) => !s.version)
      ? ['A screen with "no design" only gets its pictures: compare it with nothing and give it no differences.']
      : []),
    '',
    `Take a picture of the real, built screen for every state above, in light and in dark, in the way this project's AGENTS.md or CLAUDE.md says pictures are taken. Save each as a PNG in ${builtDir(slug)}, named <id>.<state>.<theme>.png,${example}. Never use a picture of the design file as the built screen. Do not end your turn while a command still takes pictures.`,
    DIFFERENCE_RULE,
    `Write ${comparePath(slug)} as ${COMPARE_FORMAT}. "file" is the name of the picture without its folder. "x" and "y" say where the difference is in the built picture, in percent from its left and top, and "text" says in one sentence what differs. A screen without differences has an empty list. If a picture cannot be taken, say why in "problem" and go on with the others. If the file exists, replace only the screens above and keep the rest.`,
    'Reply with one sentence per screen: how many differences it has, or why there is no picture.',
  ].join('\n');
}

// Sent once when the result of Compare is missing, broken or not whole.
export const recompareBrief = (slug: string, problem: string) =>
  `The comparison cannot be used: ${problem}. Finish it as asked above: take the pictures that are missing, then write ${comparePath(slug)} as ${COMPARE_FORMAT}, with an entry for every screen, also for one without pictures. Change no code.`;
