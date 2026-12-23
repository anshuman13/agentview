// The design step of a build: which screens it changes, the path that follows from them, the files of a design and
// what the agent is told in each turn. The server keeps the state, both apps show it.

export type DesignApp = 'desktop' | 'phone';
export type ScreenChange = 'new' | 'layout' | 'small';
export type DesignPath = 'design' | 'picture' | 'none';
export type DesignScreen = {
  id: string;
  name: string;
  app: DesignApp;
  change: ScreenChange;
  why: string;
  // A screen that exists and that this one should look like. image: the path of its picture.
  reference?: { name: string; image: string };
};
export type ScreenList = { title: string; screens: DesignScreen[] };

export const DESIGN_STATES = ['filled', 'empty', 'loading', 'failed'] as const;
export type DesignState = (typeof DESIGN_STATES)[number];
export const DESIGN_THEMES = ['light', 'dark'] as const;
export type DesignTheme = (typeof DESIGN_THEMES)[number];

// x and y are percent of the picture, from its top left.
export type ComparePicture = { state: DesignState; theme: DesignTheme; file: string };
export type CompareDifference = { state: DesignState; x: number; y: number; text: string };
export type ComparedScreen = {
  id: string;
  pictures: ComparePicture[];
  differences: CompareDifference[];
  // Why pictures are missing.
  problem?: string;
};
export type Comparison = { screens: ComparedScreen[] };

// A note pinned on a version. under: the text of the element at that spot.
export type DesignNote = { state: DesignState; x: number; y: number; under: string; text: string };
export type ScreenVersion = { screen: DesignScreen; version: number };

// Why a run waits in the design step or in Compare.
export const CHOOSE_PATH = 'Choose how to start: design first';
export const LOOK_AT_DESIGN = 'Look at the design';
export const LOOK_AT_BUILT = 'Look at the built screens';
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

export const DESIGN_DIR = '.agentview/designs';
export const MAX_DESIGN_BYTES = 1_000_000;
const SCREENS_FILE = 'screens.json';
const COMPARE_FILE = 'compare.json';
const KEBAB = '[a-z0-9]+(?:-[a-z0-9]+)*';
const ID = new RegExp(`^${KEBAB}$`);
const VERSION_FILE = new RegExp(`^(${KEBAB})\\.v([1-9]\\d{0,3})\\.html$`);
const SCREENS_PATH = new RegExp(`(?:^|/)\\.(?:mekk|agentview)/designs/(${KEBAB})/screens\\.json$`);

export const designDir = (slug: string) => `${DESIGN_DIR}/${slug}`;
export const screensPath = (slug: string) => `${designDir(slug)}/${SCREENS_FILE}`;
export const comparePath = (slug: string) => `${designDir(slug)}/${COMPARE_FILE}`;
export const builtDir = (slug: string) => `${designDir(slug)}/built`;
export const versionFile = (id: string, version: number) => `${id}.v${version}.html`;
export const versionPath = (slug: string, id: string, version: number) =>
  `${designDir(slug)}/${versionFile(id, version)}`;
export const builtFile = (id: string, state: DesignState, theme: DesignTheme) => `${id}.${state}.${theme}.png`;
// A screen with a small change as it was before the build.
export const beforeFile = (id: string, theme: DesignTheme) => `${id}.before.${theme}.png`;

// The slug of a screens.json the agent wrote, null for any other file.
export const screensSlug = (path: string) => SCREENS_PATH.exec(path)?.[1] ?? null;

export function parseVersionFile(name: string) {
  const m = VERSION_FILE.exec(name);
  return m && { id: m[1], version: +m[2] };
}

const decoded = (text: string) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

function attribute(tag: string, name: string) {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return m && decoded(m[1] ?? m[2]).trim();
}

// What a version says about itself. A state that is not in `states` cannot occur and gets no button.
export function designMeta(html: string): { summary: string; states: DesignState[] } {
  const tags = [...html.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)].map((m) => m[0]);
  const content = (name: string) => {
    const tag = tags.find((t) => attribute(t, 'name')?.toLowerCase() === name);
    return (tag && attribute(tag, 'content')) || '';
  };
  const without = content('design-without')
    .toLowerCase()
    .split(/[\s,]+/);
  return {
    summary: content('design-summary'),
    states: DESIGN_STATES.filter((s) => s === 'filled' || !without.includes(s)),
  };
}

// Thrown while reading a file of the agent. The message goes back to it, so it names the place.
class Broken extends Error {}

type Fields = Record<string, unknown>;

function fields(value: unknown, where: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Broken(`${where} is not an object`);
  return value as Fields;
}

function items(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) throw new Broken(`${where} is not a list`);
  return value;
}

function words(value: unknown, where: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Broken(`${where} is missing`);
  return value.trim();
}

function oneOf<T extends string>(value: unknown, known: readonly T[], where: string): T {
  const found = known.find((k) => k === value);
  if (!found) throw new Broken(`${where} is not one of ${known.join(', ')}`);
  return found;
}

function percent(value: unknown, where: string) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Broken(`${where} is not a number`);
  return Math.min(100, Math.max(0, value));
}

function unique(values: string[], what: string) {
  const twice = values.find((v, i) => values.indexOf(v) !== i);
  if (twice !== undefined) throw new Broken(`two screens have the ${what} "${twice}"`);
}

function read<T>(text: string, file: string, parse: (top: Fields) => T): { value: T } | { problem: string } {
  try {
    return { value: parse(fields(JSON.parse(text), 'the file')) };
  } catch (e) {
    if (e instanceof Broken) return { problem: `${file}: ${e.message}` };
    if (e instanceof SyntaxError) return { problem: `${file} is not valid JSON` };
    throw e;
  }
}

function screenId(value: unknown, where: string) {
  const id = words(value, where);
  if (!ID.test(id)) throw new Broken(`${where} "${id}" is not kebab-case`);
  return id;
}

// Unsure answers, such as "small or layout", count as the larger change, so a screen never skips its design by accident.
function change(value: unknown, where: string): ScreenChange {
  const said = words(value, where).toLowerCase();
  if (said === 'small') return 'small';
  return /\bnew\b/.test(said) ? 'new' : 'layout';
}

function screen(value: unknown, i: number): DesignScreen {
  const at = `screens[${i}]`;
  const s = fields(value, at);
  const name = words(s.name, `${at}.name`);
  // A spec lists screens by name, with commas between them.
  if (/[,\r\n]/.test(name)) throw new Broken(`${at}.name has a comma or a line break`);
  const ref = s.reference === undefined || s.reference === null ? null : fields(s.reference, `${at}.reference`);
  return {
    id: screenId(s.id, `${at}.id`),
    name,
    app: oneOf(s.app, ['desktop', 'phone'], `${at}.app`),
    change: change(s.change, `${at}.change`),
    why: words(s.why, `${at}.why`),
    ...(ref && {
      reference: { name: words(ref.name, `${at}.reference.name`), image: words(ref.image, `${at}.reference.image`) },
    }),
  };
}

// The list of screens, or what is wrong with it. A broken list never reads as an empty one.
export function parseScreens(text: string): { list: ScreenList } | { problem: string } {
  const got = read(text, SCREENS_FILE, (top): ScreenList => {
    const title = words(top.title, 'title');
    const screens = items(top.screens, 'screens').map(screen);
    unique(
      screens.map((s) => s.id),
      'id',
    );
    unique(
      screens.map((s) => s.name.toLowerCase()),
      'name',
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
  return { id: screenId(s.id, `${at}.id`), pictures, differences, ...(problem && { problem }) };
}

export function parseCompare(text: string): { comparison: Comparison } | { problem: string } {
  const got = read(text, COMPARE_FILE, (top): Comparison => {
    const screens = items(top.screens, 'screens').map(compared);
    unique(
      screens.map((s) => s.id),
      'id',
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

const APP_VIEW: Record<DesignApp, string> = {
  desktop: 'the desktop app, 1280px wide',
  phone: 'the phone app, 390px wide',
};

const stateRule = DESIGN_STATES.map((s) => `html[data-state="${s}"]`).join(', ');

const DRAW_RULES = [
  "Before you draw, read the project's design rules, its own tokens and its shared parts, and use their colours, type, spacing and components. Do not invent a part the project already has.",
  'Fill it with real looking content of the kind the screen will hold: no placeholder text, no "Lorem ipsum", no "Item 1".',
  'Give the screen one main button; every other action is quieter.',
  `Draw all four states in the one file, chosen by CSS alone: ${stateRule}. Empty says what belongs there and offers the first step, and failed says what went wrong and offers a way out, such as trying again.`,
  'Draw both themes with CSS variables under html[data-theme="light"] and html[data-theme="dark"]. The file starts as <html data-state="filled" data-theme="light">.',
  'If a state cannot occur, leave it out and name it in <meta name="design-without" content="loading">, with commas between several.',
  'Say in one sentence what this version shows or what changed since the last one in <meta name="design-summary" content="...">.',
  'The file is self-contained and under 1 MB: inline CSS, no scripts, nothing loaded from outside (images as inline SVG or data URIs).',
  'Change no code and write no spec.',
];
const KEEP_VERSIONS = 'Never edit or delete an earlier version.';

// from: the version it goes on from, none for a first one.
export type Drawing = ScreenVersion & { from?: number };

// The version a message is about. next: the number a complete redesign of it gets.
export type Change = ScreenVersion & { next: number };

const about = ({ screen: s, version }: ScreenVersion, slug: string) =>
  `- ${versionPath(slug, s.id, version)}: ${s.name}, for ${APP_VIEW[s.app]}.`;

const changeLine = (slug: string, c: Change) =>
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

const noteLine = (n: DesignNote, i: number) =>
  `${i + 1}. In the ${n.state} state, at ${Math.round(n.x)}% from the left and ${Math.round(n.y)}% from the top${n.under ? `, on ${JSON.stringify(n.under)}` : ''}: ${n.text}`;

// The second round of a build that waits for nobody.
export const CHECK_YOURSELF =
  'Nobody looks at this design before the build, so check it yourself. Compare the last version with its reference and with every rule below, then write the next version with its weakest points fixed.';

// What you said about a version: the text of the box and the pinned notes.
export type DrawAsk = { text: string; notes: DesignNote[] };

export function drawBrief(o: {
  slug: string;
  request: string;
  drawings: Drawing[];
  changes?: Change[];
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
    ...[...DRAW_RULES, ...(changes.length ? [] : [KEEP_VERSIONS])].map((r) => `- ${r}`),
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
    `Name the spec .agentview/specs/${slug}.md. After its "Final check:" line write the line "Design: ${designDir(slug)}". A task that changes a screen names it in its "Screens:" line with the approved version, exactly as "Screens: <name> (design v<N>)", with commas between several: ${approved.map((a) => screenRef(a)).join(', ')}. A screen of ${screensPath(slug)} without a design is named as "<name> (small)". A screen that is not on that list is not part of this build.`,
  ].join('\n');

export const screenRef = ({ screen: s, version }: ScreenVersion) => `${s.name} (design v${version})`;

// One line per approved screen a task changes, for the task's own file.
export const taskDesigns = (slug: string, screens: DesignScreen[], named: { name: string; version?: number }[]) =>
  named.flatMap(({ name, version }) => {
    const s = screens.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return s && version ? [`- ${s.name}: ${versionPath(slug, s.id, version)}`] : [];
  });

// For the file of the first task that changes a screen without a design. dir: the design's folder, as a full path,
// because a helper works in a folder of its own.
export const beforePictures = (dir: string, screens: DesignScreen[]) => [
  `Before you change any code, take a picture of each screen below as it is now, filled with content, in light and in dark, in the way this project's AGENTS.md or CLAUDE.md says pictures are taken. Skip a picture whose file exists. When one cannot be taken, go on without it.`,
  ...screens.map((s) => `- ${s.name}: ${DESIGN_THEMES.map((t) => `${dir}/${beforeFile(s.id, t)}`).join(' and ')}`),
];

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
    'Look at every picture beside the design in the same state and theme. A difference is something a user would see: a missing, extra or moved part, other wording, spacing, size or colour, or a state without its way out. Example content that differs is not a difference.',
    `Write ${comparePath(slug)} as ${COMPARE_FORMAT}. "file" is the name of the picture without its folder. "x" and "y" say where the difference is in the built picture, in percent from its left and top, and "text" says in one sentence what differs. A screen without differences has an empty list. If a picture cannot be taken, say why in "problem" and go on with the others. If the file exists, replace only the screens above and keep the rest.`,
    'Reply with one sentence per screen: how many differences it has, or why there is no picture.',
  ].join('\n');
}

// Sent once when the result of Compare is missing, broken or not whole.
export const recompareBrief = (slug: string, problem: string) =>
  `The comparison cannot be used: ${problem}. Finish it as asked above: take the pictures that are missing, then write ${comparePath(slug)} as ${COMPARE_FORMAT}, with an entry for every screen, also for one without pictures. Change no code.`;

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// A built screen that goes back, as a task for the spec with its lines under it. markdown: the spec, where the round
// makes the task's text its own, because a run knows a task by its text.
export function sentBackTask(
  markdown: string,
  o: {
    slug: string;
    screen: DesignScreen;
    version?: number;
    differences: CompareDifference[];
    note: string;
  },
) {
  const { slug, screen: s, version, note } = o;
  const title = `${version ? `Make the built screen ${s.name} match its design` : `Change the built screen ${s.name}`}, round`;
  let round = 1;
  while (markdown.includes(`${title} ${round}`)) round++;
  const ref = version ? screenRef({ screen: s, version }) : `${s.name}${s.change === 'small' ? ' (small)' : ''}`;
  return [
    `${title} ${round}`,
    ...o.differences.map(
      (d, i) =>
        `  Difference ${i + 1}, in the ${d.state} state, at ${Math.round(d.x)}% from the left and ${Math.round(d.y)}% from the top of the built picture: ${oneLine(d.text)}`,
    ),
    ...(note.trim() ? [`  Note from the user, which goes before the design: ${oneLine(note)}`] : []),
    `  Pictures of it as built: ${builtDir(slug)}`,
    `  Screens: ${ref}`,
    '  Done when: what stands above is right in every state and in both themes.',
  ].join('\n');
}
