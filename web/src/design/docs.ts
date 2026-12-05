import type { ComponentPropsWithRef, ComponentPropsWithoutRef } from 'react';
import type { AskRowProps, BadgeProps, ButtonProps, CardProps, ChipProps, ConfirmProps, EmptyStateProps, IconButtonProps, MenuProps, PanelProps, QuickPickProps, RowProps, SectionProps, SheetProps, SkeletonProps } from '../ui';

export type PropDoc = { name: string; type: string; default?: string; description: string };

export type ComponentDoc = {
  name: string;
  slug: string;
  summary: string;
  // Every index export the page covers, the main component first.
  exports: string[];
  props: PropDoc[];
  // The main component's own prop names (not the native element's), checked by tsc against its Props type.
  keys?: readonly string[];
  variants: string[];
  do: string;
  dont: string;
};

type Own<P, N> = Exclude<keyof P, keyof N>;

// keysOf<Props, Native>()('a', 'b') compiles only when it lists every own key of Props exactly once.
export const keysOf = <P, N = object>() => <const K extends readonly Own<P, N>[]>(...keys: K & (Exclude<Own<P, N>, K[number]> extends never ? unknown : { missing: Exclude<Own<P, N>, K[number]> })): readonly string[] => keys as readonly string[];

// rel and title are HTML attributes too; a prop the component documents itself is left out of Native.
type NativeButton = Omit<ComponentPropsWithRef<'button'>, 'children' | 'rel'>;
const p = (name: string, type: string, description: string, def?: string): PropDoc => ({ name, type, description, ...(def && { default: def }) });

export const COMPONENTS: ComponentDoc[] = [
  {
    name: 'Button', slug: 'button', exports: ['Button', 'ShowAll', 'ShowToggle'],
    summary: 'iOS button styles: one filled primary action per screen, gray by default. With href it renders a link with the same look.',
    props: [
      p('variant', "'filled' | 'tinted' | 'gray' | 'plain' | 'danger'", 'Style; primary, secondary and quiet are the old names', 'gray'),
      p('size', "'sm' | 'md' | 'lg'", '28, 34 or 50px high; 44px hit area on touch', 'md'),
      p('icon', 'string', 'Codicon or line icon before the label'),
      p('href', 'string', 'Renders an <a> with the same classes'),
      p('target', 'string', 'Link target, with href'),
      p('rel', 'string', 'Link rel, with href'),
      p('children', 'ReactNode', 'Label'),
    ],
    keys: keysOf<ButtonProps, NativeButton>()('variant', 'size', 'icon', 'href', 'target', 'rel', 'children'),
    variants: ['filled', 'tinted', 'gray', 'plain', 'danger', 'sm', 'md', 'lg', 'disabled', 'with icon'],
    do: 'One filled Button for the one primary action; the rest gray or plain',
    dont: 'Two filled Buttons side by side, or a Button styled as a link in running text',
  },
  {
    name: 'IconButton', slug: 'iconbutton', exports: ['IconButton'],
    summary: 'A square icon-only button; its label is the accessible name and tooltip.',
    props: [
      p('icon', 'string', 'Codicon or line icon name'),
      p('label', 'string', 'Accessible name, shown as the tooltip'),
      p('size', "'sm' | 'md'", '28 or 36px; 44px on touch', 'md'),
      p('on', 'boolean', 'Toggled on: accent text'),
      p('small', 'boolean', 'Smaller glyph'),
      p('spin', 'boolean', 'Spins the glyph (refresh, loading)'),
      p('href', 'string', 'Renders a link that opens in a new tab'),
    ],
    keys: keysOf<IconButtonProps, Omit<ComponentPropsWithRef<'button'>, 'children'>>()('icon', 'label', 'size', 'on', 'small', 'spin', 'href'),
    variants: ['sm', 'md', 'on', 'disabled', 'spin', 'link'],
    do: 'A grey glyph with a short label: "More", "Close", "Copy link"',
    dont: 'A coloured icon, or an IconButton without a label',
  },
  {
    name: 'Chip', slug: 'chip', exports: ['Chip'],
    summary: 'Filter and quick-pick chips for a pick from 2 to 5 values; a static .chip is a read-only tag.',
    props: [
      p('on', 'boolean', 'Selected: neutral selected fill'),
      p('late', 'boolean', 'Overdue: error text'),
      p('tone', "'work' | 'personal' | 'accent'", 'Profile or accent tint'),
      p('quiet', 'boolean', 'Muted text, no fill'),
      p('size', "'sm' | 'md'", 'Height', 'md'),
      p('icon', 'string', 'Icon before the label'),
      p('href', 'string', 'Renders an <a> with the same classes'),
      p('target', 'string', 'Link target, with href'),
      p('rel', 'string', 'Link rel, with href'),
      p('children', 'ReactNode', 'Label'),
    ],
    keys: keysOf<ChipProps, NativeButton>()('on', 'late', 'tone', 'quiet', 'size', 'icon', 'href', 'target', 'rel', 'children'),
    variants: ['sm', 'md', 'on', 'late', 'work', 'personal', 'accent', 'quiet', 'with icon', 'link'],
    do: 'Three Chips to pick Today, Week or All',
    dont: 'Decorative Chips that do nothing, or Chips for one on/off setting (that is a Switch)',
  },
  {
    name: 'Field', slug: 'field', exports: [],
    summary: 'The look of native inputs, textareas and selects: field fill, no border at rest, a strong border while focused.',
    props: [
      p('placeholder', 'string', "The field's hint; no hint paragraph under it"),
      p('disabled', 'boolean', '50% opacity'),
      p('rows', 'number', 'Textarea height'),
    ],
    variants: ['text', 'with value', 'placeholder', 'disabled', 'textarea', 'focused'],
    do: 'A field whose placeholder is the hint: "Search tasks"',
    dont: 'A field with a sentence of help text under it',
  },
  {
    name: 'Menu', slug: 'menu', exports: ['Menu', 'MenuItem', 'MenuSeparator', 'MoreMenu'],
    summary: 'A popover of actions under its trigger; a bottom sheet at phone width. Arrow keys, Home, End, typeahead, Esc.',
    props: [
      p('trigger', 'RefObject<HTMLElement | null>', 'The button it opens under and refocuses on close'),
      p('onClose', '() => void', 'Called on Esc, outside press or a pick'),
      p('className', 'string', 'Extra class on the menu'),
      p('children', 'ReactNode', 'MenuItem and MenuSeparator'),
    ],
    keys: keysOf<MenuProps>()('trigger', 'onClose', 'className', 'children'),
    variants: ['items', 'with icon', 'link', 'separator', 'danger', 'phone sheet', 'focused'],
    do: 'Icons on every item or on none; the danger item last',
    dont: 'Icons on some items only, or a list of choices with icons',
  },
  {
    name: 'Sheet', slug: 'sheet', exports: ['Sheet'],
    summary: 'The bottom sheet: scrim, drag handle, Back and Esc, role="dialog" with its label.',
    props: [
      p('label', 'string', 'Accessible name of the dialog'),
      p('onClose', '() => void', 'Called by scrim, drag, Esc and Back'),
      p('onBack', '() => void', 'Esc and Back call this instead, for a sub-view'),
      p('className', 'string', 'Appended to as-sheet'),
      p('overlayClassName', 'string', 'Replaces as-sheet-overlay'),
      p('active', 'boolean', 'False while another sheet sits on top', 'true'),
      p('noSwipe', 'boolean', 'Sets data-no-swipe'),
      p('children', 'ReactNode', 'Body after the handle'),
    ],
    keys: keysOf<SheetProps>()('label', 'onClose', 'onBack', 'className', 'overlayClassName', 'active', 'noSwipe', 'children'),
    variants: ['open', 'closes on Escape, Back or backdrop'],
    do: 'Mount the Sheet only while open: {open && <Sheet>}',
    dont: 'Copy the overlay, handle and dialog markup into a feature',
  },
  {
    name: 'Row', slug: 'row', exports: ['Row'],
    summary: 'A list row: leading, title, one meta line, one state slot and a More menu. A button, a link or plain.',
    props: [
      p('leading', 'ReactNode', 'Check, icon or avatar, 24px'),
      p('title', 'ReactNode', 'Short title'),
      p('meta', 'ReactNode', 'The current value, in meta type'),
      p('below', 'ReactNode', 'Content under the text'),
      p('state', 'ReactNode', 'At most one Badge or status word; null keeps the slot'),
      p('trailing', 'ReactNode', 'Chevrons or counts outside the anatomy'),
      p('menu', 'ReactNode', 'MenuItems behind the More button; long press opens it'),
      p('lines', '1 | 2', 'Lines before an ellipsis', '2'),
      p('href', 'string', 'Renders a link row'),
      p('plain', 'boolean', 'A div that holds its own controls'),
      p('action', 'ReactNode', 'One IconButton sm beside the row'),
      p('onLongPress', '() => void', 'Replaces the long press that opens menu'),
    ],
    keys: keysOf<RowProps, Omit<ComponentPropsWithoutRef<'button'>, 'title' | 'children'>>()('leading', 'title', 'meta', 'below', 'state', 'trailing', 'menu', 'lines', 'href', 'plain', 'action', 'onLongPress'),
    variants: ['button', 'link', 'plain', 'action', 'leading', 'state', 'menu', 'two lines', 'focused'],
    do: 'Title and its value as meta: "Away" under "Status"',
    dont: 'A sentence in the meta line, or two state badges in one row',
  },
  {
    name: 'AskRow', slug: 'askrow', exports: ['AskRow'],
    summary: 'A Row with up to two actions at its end: one primary and a More menu.',
    props: [
      p('actions', 'ReactNode', 'One primary Button sm and an optional More IconButton'),
      p('children', 'ReactNode', 'Content under the row'),
    ],
    keys: keysOf<AskRowProps, Omit<RowProps, 'action' | 'href' | 'plain' | 'className'>>()('actions', 'children'),
    variants: ['no actions', 'one action', 'primary and More', 'focused'],
    do: 'One primary action, the rest behind More',
    dont: 'Three buttons side by side at the end of a row',
  },
  {
    name: 'Panel', slug: 'panel', exports: ['Panel', 'SearchBox'],
    summary: "Claude's list card: group-card fill, large radius, no shadow, optional header. SearchBox is the pill search above a list.",
    props: [
      p('title', 'ReactNode', 'Header title'),
      p('action', 'ReactNode', 'One IconButton sm or plain Button sm in the header'),
      p('padding', "'sm' | 'md'", 'sm for panels holding rows', 'md'),
    ],
    keys: keysOf<PanelProps, Omit<ComponentPropsWithRef<'section'>, 'title'>>()('title', 'action', 'padding'),
    variants: ['md', 'sm', 'title', 'action', 'no title'],
    do: 'Separate groups with space and one hairline',
    dont: 'A Panel inside a Panel',
  },
  {
    name: 'Card', slug: 'card', exports: ['Card', 'CardGrid'],
    summary: 'A preview card for trips and sketches: cover, one-line title and a meta caption, in a CardGrid.',
    props: [
      p('cover', 'ReactNode', 'Image or iframe, 16:10'),
      p('title', 'ReactNode', 'One line'),
      p('meta', 'ReactNode', 'Caption under the title'),
      p('selected', 'boolean', 'Selected layer and aria-pressed'),
    ],
    keys: keysOf<CardProps, Omit<ComponentPropsWithoutRef<'button'>, 'title'>>()('cover', 'title', 'meta', 'selected'),
    variants: ['cover', 'selected', 'extra content'],
    do: 'Cards for things with a picture: trips, sketches',
    dont: 'Cards for a list of text items (that is a Row list)',
  },
  {
    name: 'Badge', slug: 'badge', exports: ['Badge'],
    summary: 'The status word pill: waiting, sent, skipped, failed, done, late, new and running.',
    props: [
      p('status', "'waiting' | 'sent' | 'skipped' | 'failed' | 'done' | 'late' | 'new' | 'running'", 'The status word and tone'),
      p('label', 'string', 'Replaces the word only for the allowed labels (Needs you, Live, Overdue)'),
      p('reason', 'string', 'aria-label and title, never visible'),
      p('count', 'number', 'Shows "N word"'),
    ],
    keys: keysOf<BadgeProps>()('status', 'label', 'reason', 'count'),
    variants: ['waiting', 'sent', 'skipped', 'failed', 'done', 'late', 'new', 'running', 'count', 'label'],
    do: 'One Badge per row, a status word: "Failed", "2 failed"',
    dont: 'Free text in a Badge, or two Badges in one row',
  },
  {
    name: 'EmptyState', slug: 'emptystate', exports: ['EmptyState'],
    summary: 'A quiet empty prompt: grey icon, a noun-phrase title, one short hint and at most one action.',
    props: [
      p('icon', 'string', 'Grey icon above the title'),
      p('area', 'string', 'Codex area that tints the icon'),
      p('title', 'ReactNode', 'Sentence-case noun phrase, no period'),
      p('hint', 'ReactNode', 'One short line, no period'),
      p('action', 'ReactNode', 'One Button sm'),
      p('size', "'sm' | 'md'", 'md for a view, sm inside a panel', 'md'),
    ],
    keys: keysOf<EmptyStateProps>()('icon', 'area', 'title', 'hint', 'action', 'size'),
    variants: ['md', 'sm', 'with icon and action', 'title only'],
    do: '"No past meetings yet" with one action',
    dont: 'A paragraph explaining how the feature works',
  },
  {
    name: 'Skeleton', slug: 'skeleton', exports: ['Skeleton', 'Loading'],
    summary: 'Skeleton rows stand in for a list while it loads; Loading is a centred spinner with one line.',
    props: [p('rows', 'number', 'Skeleton rows', '4')],
    keys: keysOf<SkeletonProps>()('rows'),
    variants: ['skeleton', 'loading', 'loading with text'],
    do: 'Skeleton rows the shape of the list that is coming',
    dont: 'A spinner alone with no text, or motion as the only sign of loading',
  },
  {
    name: 'Section', slug: 'section', exports: ['Section'],
    summary: 'The header above a list: label, quiet count, one trailing action; collapsible with a chevron.',
    props: [
      p('label', 'ReactNode', 'Sentence-case label'),
      p('count', 'number | string | string[]', 'Quiet count badge; sectionCount(n) omits 0'),
      p('action', 'ReactNode', 'One IconButton sm or plain Button sm'),
      p('open', 'boolean', 'Expanded, with onToggle'),
      p('onToggle', '() => void', 'Makes the header a button with aria-expanded'),
    ],
    keys: keysOf<SectionProps>()('label', 'count', 'action', 'open', 'onToggle'),
    variants: ['plain', 'count', 'action', 'collapsible', 'sticky', 'focused'],
    do: 'The full row count of the list it heads, including rows behind Show all',
    dont: 'A count over a single card, form or free text',
  },
  {
    name: 'Confirm', slug: 'confirm', exports: ['Confirm'],
    summary: 'The confirm dialog: icon, title, one detail line, optional input, Cancel and one action.',
    props: [
      p('title', 'string', 'Question, also the accessible name'),
      p('detail', 'string', 'One line about what happens'),
      p('body', 'ReactNode', 'Extra content under the detail'),
      p('warning', 'string', 'A warning line'),
      p('action', 'string', 'The action button label: the verb'),
      p('icon', 'string', 'Icon', 'warning'),
      p('cancel', 'string', 'Cancel label', 'Cancel'),
      p('neutral', 'boolean', 'Primary instead of destructive action'),
      p('input', '{ value, placeholder, maxLength? }', 'Asks for a value'),
      p('extra', '{ label, run }', 'A third button'),
      p('run', '(value: string) => Promise<unknown>', 'Runs on the action'),
      p('onClose', '() => void', 'Called after it closes'),
    ],
    keys: keysOf<ConfirmProps>()('title', 'detail', 'body', 'warning', 'action', 'icon', 'cancel', 'neutral', 'input', 'extra', 'run', 'onClose'),
    variants: ['destructive', 'neutral', 'with input'],
    do: 'The action button names the verb: "Delete", "Rename"',
    dont: '"OK" and "Cancel", or a confirm for something Undo could take back',
  },
  {
    name: 'QuickPick', slug: 'quickpick', exports: ['QuickPick'],
    summary: 'A filtered list of choices under an anchor: type to filter, arrows to move, Enter to pick.',
    props: [
      p('title', 'string', 'What is being picked'),
      p('note', 'string', 'One line under the title'),
      p('items', 'PickItem[]', 'value, label, detail and disabled'),
      p('current', 'string | null', 'The current value, focused first'),
      p('anchor', 'DOMRect', 'Where it opens'),
      p('extra', '(q: string) => PickItem[]', 'Items made from the query'),
      p('onPick', '(value: string) => void', 'Called with the picked value'),
      p('onClose', '() => void', 'Called on Esc or outside press'),
    ],
    keys: keysOf<QuickPickProps>()('title', 'note', 'items', 'current', 'anchor', 'extra', 'onPick', 'onClose'),
    variants: ['list', 'current', 'disabled item'],
    do: 'A QuickPick for a long list such as models or repos',
    dont: 'A QuickPick for 2 to 5 values (those are Chips)',
  },
];

export const docBySlug = (slug: string) => COMPONENTS.find((c) => c.slug === slug);
