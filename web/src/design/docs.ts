import type { ComponentPropsWithRef, ComponentPropsWithoutRef } from 'react';
import type { HeadingProps, InlineProps, LinkProps, StackProps, TextProps } from '../ui';
import type { CheckboxProps, RadioGroupProps, SelectProps, SwitchProps, TextFieldProps } from '../ui';
import type { DialogProps, PopoverProps, ToastProps, TooltipProps } from '../ui';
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
type NativeDiv = ComponentPropsWithoutRef<'div'>;
type NativeP = Omit<ComponentPropsWithoutRef<'p'>, 'role'>;
type NativeH = Omit<ComponentPropsWithoutRef<'h2'>, 'role'>;
type NativeA = Omit<ComponentPropsWithoutRef<'a'>, 'href'>;
const GAP = "'0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '10' | '12' | '16' | '20' | '24'";
const p = (name: string, type: string, description: string, def?: string): PropDoc => ({ name, type, description, ...(def && { default: def }) });
type NativeInput = Omit<ComponentPropsWithRef<'input'>, 'size' | 'onChange' | 'ref'>;
type NativeCheck = Omit<ComponentPropsWithRef<'input'>, 'size' | 'type'>;
type NativeSelect = Omit<ComponentPropsWithRef<'select'>, 'size'>;
const FIELD = [
  p('label', 'ReactNode', 'Label above the control, tied to it with for'),
  p('hint', 'ReactNode', 'One short line under the control, through aria-describedby'),
  p('error', 'ReactNode', 'Says what is wrong; replaces the hint and sets aria-invalid'),
  p('invalid', 'boolean', 'aria-invalid without a message (the error is shown elsewhere)'),
];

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
  {
    name: 'Stack', slug: 'stack', exports: ['Stack'],
    summary: 'A vertical stack with a --sp-* gap: groups on a page, fields in a form. Replaces flex-column feature CSS.',
    props: [
      p('gap', GAP, 'Space step between children (the --sp-* name)', "'6'"),
      p('align', "'stretch' | 'start' | 'center' | 'end'", 'Cross-axis alignment', "'stretch'"),
      p('as', "'div' | 'section' | 'ul' | 'ol' | 'header' | 'footer' | 'main' | 'nav' | 'form'", 'Element', "'div'"),
    ],
    keys: keysOf<StackProps, NativeDiv>()('gap', 'align', 'as'),
    variants: ['gap 2', 'gap 6', 'gap 12', 'align start', 'align center', 'as section'],
    do: 'Space between groups from one step: gap="12" between sections, gap="6" inside',
    dont: 'A margin on each child, or a box around each group to separate it',
  },
  {
    name: 'Inline', slug: 'inline', exports: ['Inline'],
    summary: 'A horizontal run with a --sp-* gap, centred on the cross axis: a header with its action, a row of buttons or chips.',
    props: [
      p('gap', GAP, 'Space step between children', "'4'"),
      p('wrap', 'boolean', 'Wraps onto more lines'),
      p('justify', "'start' | 'between' | 'end' | 'center'", 'Main-axis placement', "'start'"),
      p('align', "'center' | 'start' | 'baseline' | 'stretch'", 'Cross-axis alignment', "'center'"),
    ],
    keys: keysOf<InlineProps, NativeDiv>()('gap', 'wrap', 'justify', 'align'),
    variants: ['gap 4', 'gap 8', 'wrap', 'between', 'end', 'baseline'],
    do: 'A title and its one action: <Inline justify="between">',
    dont: 'Spaces or &nbsp; between buttons, or a custom flex rule per feature',
  },
  {
    name: 'Text', slug: 'text', exports: ['Text'],
    summary: 'Running text in one type role and tone. Two sizes per screen: body for titles and text, meta for values.',
    props: [
      p('role', "'body' | 'meta' | 'caption' | 'label' | 'reading'", 'Type role; meta and caption are muted', "'body'"),
      p('tone', "'default' | 'muted' | 'danger' | 'ok'", 'Text colour role', "'default'"),
      p('as', "'p' | 'span' | 'div'", 'Element', "'p'"),
      p('truncate', 'boolean', 'One line with an ellipsis'),
    ],
    keys: keysOf<TextProps, NativeP>()('role', 'tone', 'as', 'truncate'),
    variants: ['body', 'meta', 'caption', 'label', 'reading', 'muted', 'danger', 'ok', 'truncate'],
    do: 'The value as meta under its title: "Away" under "Autopilot"',
    dont: 'A third and fourth size on one screen, or colour as the only sign of an error',
  },
  {
    name: 'Heading', slug: 'heading', exports: ['Heading'],
    summary: 'A page or group heading: level sets the element, role the look. Weight and space carry hierarchy, not size jumps.',
    props: [
      p('level', '1 | 2 | 3 | 4', 'h1 to h4', '2'),
      p('role', "'large-title' | 'title' | 'headline' | 'section'", 'Type role; by default one per level (1 large-title, 2 title, 3 headline, 4 section)'),
      p('truncate', 'boolean', 'One line with an ellipsis'),
    ],
    keys: keysOf<HeadingProps, NativeH>()('level', 'role', 'truncate'),
    variants: ['large-title', 'title', 'headline', 'section', 'level 3 with title look', 'truncate'],
    do: 'One title per page, then Section labels over groups',
    dont: 'Bold body text standing in for a heading, or a heading on every row',
  },
  {
    name: 'Link', slug: 'link', exports: ['Link'],
    summary: 'An inline link in --link with the focus ring; underline on hover. external opens a new tab with noopener.',
    props: [
      p('href', 'string', 'Target'),
      p('external', 'boolean', 'Opens a new tab (target _blank, rel noopener noreferrer)'),
      p('quiet', 'boolean', 'Inherits the text colour with a faint underline, for links in meta lines'),
    ],
    keys: keysOf<LinkProps, NativeA>()('href', 'external', 'quiet'),
    variants: ['default', 'quiet', 'external', 'in running text', 'focused'],
    do: 'A link that names where it goes: "Open the spec"',
    dont: '"Click here", or a Link for an action that changes something (that is a Button)',
  },
  {
    name: 'TextField', slug: 'textfield', exports: ['TextField', 'FieldFrame'],
    summary: 'A labelled text input, or a textarea with multiline. FieldFrame is the shared anatomy (label, control, hint, error) that Select and RadioGroup use too.',
    props: [
      ...FIELD,
      p('size', "'sm' | 'md' | 'lg'", '28, 36 or 44px high (--control-*); 44px and 16px text on touch', "'md'"),
      p('multiline', 'boolean', 'Renders a textarea'),
      p('rows', 'number', 'Textarea height in lines', '3'),
      p('onChange', '(e: ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => void', 'Native change event from the input or textarea'),
      p('ref', 'Ref<HTMLInputElement & HTMLTextAreaElement>', 'The input or textarea'),
    ],
    keys: keysOf<TextFieldProps, NativeInput>()('label', 'hint', 'error', 'invalid', 'size', 'multiline', 'rows', 'onChange', 'ref'),
    variants: ['sm', 'md', 'lg', 'with hint', 'invalid', 'disabled', 'read-only', 'multiline', 'no label'],
    do: 'A short label and, only when needed, one hint line: "Name", "As on the invoice"',
    dont: 'A sentence of help text under every field, or red colour without words saying what is wrong',
  },
  {
    name: 'Select', slug: 'select', exports: ['Select'],
    summary: 'A native select with the field look and a chevron: one pick from 6 or more values, or where space is short. Native, so phones show their own picker.',
    props: [
      ...FIELD,
      p('size', "'sm' | 'md' | 'lg'", 'Height from --control-*', "'md'"),
      p('options', 'SelectOption[]', '{ value, label, disabled } list; <option> children work too'),
    ],
    keys: keysOf<SelectProps, NativeSelect>()('label', 'hint', 'error', 'invalid', 'size', 'options'),
    variants: ['sm', 'md', 'lg', 'with hint', 'invalid', 'disabled'],
    do: 'A Select for "Repeat" with Never, Every day, Every week, Every month',
    dont: 'A Select for two or three choices that fit on screen (Chips or a RadioGroup)',
  },
  {
    name: 'Checkbox', slug: 'checkbox', exports: ['Checkbox'],
    summary: 'A native checkbox in the accent fill: a yes/no saved with a form, or several picks from a list.',
    props: [...FIELD, p('size', "'sm' | 'md'", 'Box and label size', "'md'")],
    keys: keysOf<CheckboxProps, NativeCheck>()('label', 'hint', 'error', 'invalid', 'size'),
    variants: ['sm', 'md', 'checked', 'with hint', 'invalid', 'disabled'],
    do: 'Checkboxes to pick several: "Include done tasks", "Include notes"',
    dont: 'A Checkbox for a setting that applies at once (a Switch), or for one pick of many (a RadioGroup)',
  },
  {
    name: 'Switch', slug: 'switch', exports: ['Switch'],
    summary: 'An on/off setting that applies at once: a checkbox with role="switch", label first and the track at the end, accent when on.',
    props: [...FIELD, p('size', "'sm' | 'md'", 'Track size', "'md'")],
    keys: keysOf<SwitchProps, NativeCheck>()('label', 'hint', 'error', 'invalid', 'size'),
    variants: ['sm', 'md', 'on', 'off', 'with hint', 'disabled'],
    do: 'A Switch for "Autopilot" that turns it on as soon as it flips',
    dont: 'A Switch to choose between two values ("Light / Dark"), or one that waits for a Save button',
  },
  {
    name: 'RadioGroup', slug: 'radiogroup', exports: ['RadioGroup', 'Radio'],
    summary: 'One pick from 2 to 7 options shown at once: native radios sharing a name in a labelled role="radiogroup", so arrow keys move and pick.',
    props: [
      ...FIELD,
      p('size', "'sm' | 'md'", 'Radio and label size', "'md'"),
      p('name', 'string', "The radios' shared name"),
      p('value', 'string', 'The picked value (controlled)'),
      p('defaultValue', 'string', 'The first picked value (uncontrolled)'),
      p('options', 'RadioOption[]', '{ value, label, hint, disabled } list'),
      p('onChange', '(value: string) => void', 'Called with the picked value'),
      p('disabled', 'boolean', 'Disables every radio'),
      p('inline', 'boolean', 'Radios in a wrapping row instead of a column'),
      p('className', 'string', 'Class on the frame'),
    ],
    keys: keysOf<RadioGroupProps>()('label', 'hint', 'error', 'invalid', 'size', 'name', 'value', 'defaultValue', 'options', 'onChange', 'disabled', 'inline', 'className'),
    variants: ['sm', 'md', 'with option hint', 'inline', 'invalid', 'disabled'],
    do: 'A RadioGroup for Today, This week or All when each needs a hint line',
    dont: 'Radios for a single on/off (a Switch), or more than 7 options (a Select)',
  },
  {
    name: 'Dialog', slug: 'dialog', exports: ['Dialog'],
    summary: 'A modal on native <dialog>.showModal(): title, one detail line, optional content and actions at the end. Esc and the scrim close it after the exit motion and focus returns to the opener.',
    props: [
      p('title', 'string', 'The heading; labels the dialog'),
      p('detail', 'ReactNode', 'One line under the title; describes the dialog'),
      p('icon', 'string', 'A leading codicon'),
      p('tone', "'neutral' | 'warn'", 'Icon colour: accent or warning', "'neutral'"),
      p('size', "'sm' | 'md' | 'lg'", 'Width: field, column or page width', "'md'"),
      p('alert', 'boolean', 'role="alertdialog", for a question that needs an answer'),
      p('modal', 'boolean', 'False renders it open in the page flow (docs, previews)', 'true'),
      p('actions', 'ReactNode | (close) => ReactNode', 'Buttons at the end, the primary last'),
      p('children', 'ReactNode | (close) => ReactNode', 'Content under the detail'),
      p('onClose', '() => void', 'Called after it closes'),
      p('className', 'string', 'Class on the dialog element'),
    ],
    keys: keysOf<DialogProps>()('title', 'detail', 'icon', 'tone', 'size', 'alert', 'modal', 'actions', 'children', 'onClose', 'className'),
    variants: ['sm', 'md', 'alert with icon', 'with a field', 'open'],
    do: 'A Dialog for a short form that must be finished before going on, with one primary action named by its verb',
    dont: 'A Dialog for something that fits in the page or a Sheet, or one with three primary buttons',
  },
  {
    name: 'Popover', slug: 'popover', exports: ['Popover'],
    summary: 'A non-modal box beside its trigger on the popover attribute: light dismiss, focus back on the trigger, placed with CSS anchor positioning (useAnchor when missing).',
    props: [
      p('trigger', '(props: PopoverTrigger) => ReactNode', 'Renders the button; spread the props on it'),
      p('label', 'string', 'Names the box (aria-label)'),
      p('placement', "'bottom-start' | 'bottom-end' | 'top-start' | 'top-end'", 'Side and alignment; flips when there is no room', "'bottom-start'"),
      p('width', 'number', 'Width in px', '320'),
      p('inline', 'boolean', 'Shows it open in the page (docs)'),
      p('open', 'boolean', 'Open state (controlled)'),
      p('onOpenChange', '(open: boolean) => void', 'Called when it opens or closes'),
      p('children', 'ReactNode', 'The content'),
      p('className', 'string', 'Class on the box'),
    ],
    keys: keysOf<PopoverProps>()('trigger', 'label', 'placement', 'width', 'inline', 'open', 'onOpenChange', 'children', 'className'),
    variants: ['bottom-start', 'bottom-end', 'top-start', 'open (static)'],
    do: 'A Popover for a few filters that apply at once, closed by a press outside',
    dont: 'A Popover for a list of commands (a Menu) or a form with Save and Cancel (a Dialog)',
  },
  {
    name: 'Tooltip', slug: 'tooltip', exports: ['Tooltip'],
    summary: 'A short label after 500ms of mouse hover or on keyboard focus, never on touch; Esc hides it. Its text is wired to the child through aria-describedby. IconButton shows its label through it.',
    props: [
      p('text', 'string', 'One short line'),
      p('placement', "'top' | 'bottom'", 'Side of the trigger; flips when there is no room', "'top'"),
      p('describe', 'boolean', "Adds aria-describedby; off when the child's label already says it", 'true'),
      p('children', 'ReactElement', 'The one trigger element'),
    ],
    keys: keysOf<TooltipProps>()('text', 'placement', 'describe', 'children'),
    variants: ['IconButton label', 'top', 'bottom'],
    do: 'A Tooltip naming an icon-only button: "Copy link"',
    dont: 'A Tooltip holding the only copy of needed information, or a sentence of help text',
  },
  {
    name: 'Toast', slug: 'toast', exports: ['Toast', 'Toaster'],
    summary: 'One short message at the bottom after a change, with Undo when it can be taken back; raised with toast(text, { undo, action, tone }) and shown by the one Toaster in App inside a polite role="status" region.',
    props: [
      p('text', 'string', 'The message: what happened, in past tense'),
      p('tone', "'default' | 'ok' | 'err'", 'Adds a check or error icon', "'default'"),
      p('action', 'string', 'Action label, "Undo" for toast(text, { undo })'),
      p('onAction', '() => void', 'Runs the action'),
      p('inline', 'boolean', 'Shows it in the page flow (docs)'),
      p('id', 'number', 'Restarts the entry motion for a new toast'),
    ],
    keys: keysOf<ToastProps>()('text', 'tone', 'action', 'onAction', 'inline', 'id'),
    variants: ['live', 'with Undo', 'ok', 'err'],
    do: '"Task done" with Undo after a change that can be reversed',
    dont: 'A Toast for an error the user must act on, or a Confirm before a change Undo could take back',
  },
];

export const docBySlug = (slug: string) => COMPONENTS.find((c) => c.slug === slug);
