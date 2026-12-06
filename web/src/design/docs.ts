import type { ComponentPropsWithRef, ComponentPropsWithoutRef } from 'react';
import type { HeadingProps, InlineProps, LinkProps, StackProps, TextProps } from '../ui';
import type { CheckboxProps, RadioGroupProps, SelectProps, SwitchProps, TextFieldProps } from '../ui';
import type { DialogProps, PopoverProps, ToastProps, TooltipProps } from '../ui';
import type {
  ButtonProps,
  IconButtonProps,
  FilterBarProps,
  ListRowProps,
  SectionHeaderProps,
  SegmentedControlProps,
} from '../ui';
import type { AvatarProps, ProgressProps, SpinnerProps, TableProps, TabsProps } from '../ui';
import type { BadgeProps, ConfirmProps, EmptyStateProps, MenuProps, QuickPickProps, SkeletonProps } from '../ui';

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
export const keysOf =
  <P, N = object>() =>
  <const K extends readonly Own<P, N>[]>(
    ...keys: K & (Exclude<Own<P, N>, K[number]> extends never ? unknown : { missing: Exclude<Own<P, N>, K[number]> })
  ): readonly string[] =>
    keys as readonly string[];

// rel and title are HTML attributes too; a prop the component documents itself is left out of Native.
type NativeButton = Omit<ComponentPropsWithRef<'button'>, 'children' | 'rel'>;
type NativeDiv = ComponentPropsWithoutRef<'div'>;
type NativeP = Omit<ComponentPropsWithoutRef<'p'>, 'role'>;
type NativeH = Omit<ComponentPropsWithoutRef<'h2'>, 'role'>;
type NativeA = Omit<ComponentPropsWithoutRef<'a'>, 'href'>;
const GAP = "'0' | '2' | '4' | '6' | '8' | '12' | '16' | '24'";
const p = (name: string, type: string, description: string, def?: string): PropDoc => ({
  name,
  type,
  description,
  ...(def && { default: def }),
});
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
    name: 'Field',
    slug: 'field',
    exports: [],
    summary:
      'The look of native inputs, textareas and selects: field fill, no border at rest, a strong border while focused.',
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
    name: 'Menu',
    slug: 'menu',
    exports: ['Menu', 'MenuItem', 'MenuSeparator', 'MoreMenu'],
    summary: 'A popover of actions under its trigger. Arrow keys, Home, End, typeahead, Esc.',
    props: [
      p('trigger', 'RefObject<HTMLElement | null>', 'The button it opens under and refocuses on close'),
      p('onClose', '() => void', 'Called on Esc, outside press or a pick'),
      p(
        'anchor',
        'RefObject<HTMLElement | null>',
        'The box it is placed from and at least as wide as (a split button); trigger still gets focus back',
      ),
      p('className', 'string', 'Extra class on the menu'),
      p('children', 'ReactNode', 'MenuItem and MenuSeparator'),
    ],
    keys: keysOf<MenuProps>()('trigger', 'anchor', 'onClose', 'className', 'children'),
    variants: ['items', 'with icon', 'link', 'separator', 'danger', 'focused'],
    do: 'Icons on every item or on none; the danger item last',
    dont: 'Icons on some items only, or a list of choices with icons',
  },
  {
    name: 'Badge',
    slug: 'badge',
    exports: ['Badge'],
    summary: 'The status word pill: waiting, sent, skipped, failed, done, late, new and running.',
    props: [
      p(
        'status',
        "'waiting' | 'sent' | 'skipped' | 'failed' | 'done' | 'late' | 'new' | 'running'",
        'The status word and tone',
      ),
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
    name: 'EmptyState',
    slug: 'emptystate',
    exports: ['EmptyState', 'SearchBox'],
    summary:
      'An empty pane or list: look="line" is one muted 13px line with at most one action; the centred form (grey icon, noun-phrase title, one hint) is for a whole empty view.',
    props: [
      p('icon', 'string', 'Grey icon above the title'),
      p('area', 'string', 'Codex area that tints the icon'),
      p('title', 'ReactNode', 'Sentence-case noun phrase, no period'),
      p('hint', 'ReactNode', 'One short line, no period'),
      p('action', 'ReactNode', 'One small Button'),
      p('size', "'sm' | 'md'", 'md for a view, sm inside a panel', 'md'),
      p('look', "'line'", 'Design language: one 13px muted line and at most one action; icon and hint unused'),
    ],
    keys: keysOf<EmptyStateProps>()('icon', 'area', 'title', 'hint', 'action', 'size', 'look'),
    variants: ['md', 'sm', 'with icon and action', 'title only', 'line'],
    do: '"No past meetings yet" with one action',
    dont: 'A paragraph explaining how the feature works',
  },
  {
    name: 'Skeleton',
    slug: 'skeleton',
    exports: ['Skeleton', 'Loading', 'LoadingBar'],
    summary:
      'LoadingBar is the loading state: a 2px bar along the top of its panel, shown after 150ms. Loading puts it in a box with one line; Skeleton rows stand in for a list where its shape matters.',
    props: [p('rows', 'number', 'Skeleton rows', '4')],
    keys: keysOf<SkeletonProps>()('rows'),
    variants: ['skeleton', 'loading', 'loading with text', 'loading bar'],
    do: 'Skeleton rows the shape of the list that is coming',
    dont: 'A spinner alone with no text, or motion as the only sign of loading',
  },
  {
    name: 'Confirm',
    slug: 'confirm',
    exports: ['Confirm'],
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
    keys: keysOf<ConfirmProps>()(
      'title',
      'detail',
      'body',
      'warning',
      'action',
      'icon',
      'cancel',
      'neutral',
      'input',
      'extra',
      'run',
      'onClose',
    ),
    variants: ['destructive', 'neutral', 'with input'],
    do: 'The action button names the verb: "Delete", "Rename"',
    dont: '"OK" and "Cancel", or a confirm for something Undo could take back',
  },
  {
    name: 'QuickPick',
    slug: 'quickpick',
    exports: ['QuickPick', 'Overlay', 'Listbox'],
    summary:
      'A filtered list of choices under an anchor: type to filter, arrows to move, Enter to pick. Its parts are exported: Overlay (the dimmed panel with Back, also the command palette and shortcuts) and Listbox (the option list of any combobox).',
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
    dont: 'A QuickPick for 2 to 6 values (those are a SegmentedControl)',
  },
  {
    name: 'Stack',
    slug: 'stack',
    exports: ['Stack'],
    summary:
      'A vertical stack with a --space-* gap: groups on a page, fields in a form. Replaces flex-column feature CSS.',
    props: [
      p('gap', GAP, 'Space between children in px, a --space-* step', "'12'"),
      p('align', "'stretch' | 'start' | 'center' | 'end'", 'Cross-axis alignment', "'stretch'"),
      p('as', "'div' | 'section' | 'ul' | 'ol' | 'header' | 'footer' | 'main' | 'nav' | 'form'", 'Element', "'div'"),
    ],
    keys: keysOf<StackProps, NativeDiv>()('gap', 'align', 'as'),
    variants: ['gap 2', 'gap 6', 'gap 12', 'align start', 'align center', 'as section'],
    do: 'Space between groups from one step: gap="12" between sections, gap="6" inside',
    dont: 'A margin on each child, or a box around each group to separate it',
  },
  {
    name: 'Inline',
    slug: 'inline',
    exports: ['Inline'],
    summary:
      'A horizontal run with a --space-* gap, centred on the cross axis: a header with its action, a row of buttons or chips.',
    props: [
      p('gap', GAP, 'Space between children in px, a --space-* step', "'8'"),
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
    name: 'Text',
    slug: 'text',
    exports: ['Text'],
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
    name: 'Heading',
    slug: 'heading',
    exports: ['Heading'],
    summary:
      'A page or group heading: level sets the element, role the look. Weight and space carry hierarchy, not size jumps.',
    props: [
      p('level', '1 | 2 | 3 | 4', 'h1 to h4', '2'),
      p(
        'role',
        "'large-title' | 'title' | 'headline' | 'section'",
        'Type role; by default one per level (1 large-title, 2 title, 3 headline, 4 section)',
      ),
      p('truncate', 'boolean', 'One line with an ellipsis'),
    ],
    keys: keysOf<HeadingProps, NativeH>()('level', 'role', 'truncate'),
    variants: ['large-title', 'title', 'headline', 'section', 'level 3 with title look', 'truncate'],
    do: 'One title per page, then SectionHeaders over groups',
    dont: 'Bold body text standing in for a heading, or a heading on every row',
  },
  {
    name: 'Link',
    slug: 'link',
    exports: ['Link'],
    summary:
      'An inline link in --link with the focus ring; underline on hover. external opens a new tab with noopener.',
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
    name: 'TextField',
    slug: 'textfield',
    exports: ['TextField', 'FieldFrame'],
    summary:
      'A labelled text input, or a textarea with multiline. FieldFrame is the shared anatomy (label, control, hint, error) that Select and RadioGroup use too.',
    props: [
      ...FIELD,
      p('size', "'sm' | 'md' | 'lg'", 'Kept for callers; inputs are 26px (--h-control), sm uses 12px text', "'md'"),
      p('multiline', 'boolean', 'Renders a textarea'),
      p('rows', 'number', 'Textarea height in lines', '3'),
      p(
        'bare',
        'boolean',
        'The control alone, without label or frame, for composers and inline editors whose container draws the field',
      ),
      p(
        'onChange',
        '(e: ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => void',
        'Native change event from the input or textarea',
      ),
      p('ref', 'Ref<HTMLInputElement> | Ref<HTMLTextAreaElement>', 'The input, or the textarea with multiline'),
    ],
    keys: keysOf<TextFieldProps, NativeInput>()(
      'label',
      'hint',
      'error',
      'invalid',
      'size',
      'multiline',
      'rows',
      'bare',
      'onChange',
      'ref',
    ),
    variants: [
      'sm',
      'md',
      'lg',
      'with hint',
      'invalid',
      'disabled',
      'read-only',
      'multiline',
      'no label',
      'search and message',
    ],
    do: 'A short label and, only when needed, one hint line: "Name", "As on the invoice"',
    dont: 'A sentence of help text under every field, or red colour without words saying what is wrong',
  },
  {
    name: 'Select',
    slug: 'select',
    exports: ['Select'],
    summary:
      'A native select with the field look and a chevron: one pick from 6 or more values, or where space is short.',
    props: [
      ...FIELD,
      p('size', "'sm' | 'md' | 'lg'", 'md 26px (--h-control), sm and lg 28px (--h-nav)', "'md'"),
      p('options', 'SelectOption[]', '{ value, label, disabled } list; <option> children work too'),
      p('bare', 'boolean', 'The native select alone, styled by className (a chip-style picker or an inline filter)'),
    ],
    keys: keysOf<SelectProps, NativeSelect>()('label', 'hint', 'error', 'invalid', 'size', 'options', 'bare'),
    variants: ['sm', 'md', 'lg', 'with hint', 'invalid', 'disabled'],
    do: 'A Select for "Repeat" with Never, Every day, Every week, Every month',
    dont: 'A Select for two or three choices that fit on screen (a SegmentedControl or a RadioGroup)',
  },
  {
    name: 'Checkbox',
    slug: 'checkbox',
    exports: ['Checkbox'],
    summary: 'A native checkbox in the accent fill: a yes/no saved with a form, or several picks from a list.',
    props: [...FIELD, p('size', "'sm' | 'md'", 'Box and label size', "'md'")],
    keys: keysOf<CheckboxProps, NativeCheck>()('label', 'hint', 'error', 'invalid', 'size'),
    variants: ['sm', 'md', 'checked', 'with hint', 'invalid', 'disabled'],
    do: 'Checkboxes to pick several: "Include done tasks", "Include notes"',
    dont: 'A Checkbox for a setting that applies at once (a Switch), or for one pick of many (a RadioGroup)',
  },
  {
    name: 'Switch',
    slug: 'switch',
    exports: ['Switch'],
    summary:
      'An on/off setting that applies at once: a checkbox with role="switch", label first and the track at the end, accent when on.',
    props: [...FIELD, p('size', "'sm' | 'md'", 'Track size', "'md'")],
    keys: keysOf<SwitchProps, NativeCheck>()('label', 'hint', 'error', 'invalid', 'size'),
    variants: ['sm', 'md', 'on', 'off', 'with hint', 'disabled'],
    do: 'A Switch for "Autopilot" that turns it on as soon as it flips',
    dont: 'A Switch to choose between two values ("Light / Dark"), or one that waits for a Save button',
  },
  {
    name: 'RadioGroup',
    slug: 'radiogroup',
    exports: ['RadioGroup', 'Radio'],
    summary:
      'One pick from 2 to 7 options shown at once: native radios sharing a name in a labelled role="radiogroup", so arrow keys move and pick.',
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
    keys: keysOf<RadioGroupProps>()(
      'label',
      'hint',
      'error',
      'invalid',
      'size',
      'name',
      'value',
      'defaultValue',
      'options',
      'onChange',
      'disabled',
      'inline',
      'className',
    ),
    variants: ['sm', 'md', 'with option hint', 'inline', 'invalid', 'disabled'],
    do: 'A RadioGroup for Today, This week or All when each needs a hint line',
    dont: 'Radios for a single on/off (a Switch), or more than 7 options (a Select)',
  },
  {
    name: 'Dialog',
    slug: 'dialog',
    exports: ['Dialog'],
    summary:
      'A modal on native <dialog>.showModal(): title, one detail line, optional content and actions at the end. Esc and the scrim close it after the exit motion and focus returns to the opener.',
    props: [
      p('title', 'string', 'The heading; labels the dialog'),
      p('detail', 'ReactNode', 'One line under the title; describes the dialog'),
      p('icon', 'string', 'A leading codicon'),
      p('tone', "'neutral' | 'warn'", 'Icon colour: accent or warning', "'neutral'"),
      p('size', "'sm' | 'md' | 'lg'", 'Width: field, column or page width', "'md'"),
      p('alert', 'boolean', 'role="alertdialog", for a question that needs an answer'),
      p('modal', 'boolean', 'False renders it open in the page flow (docs, previews)', 'true'),
      p(
        'bare',
        'boolean',
        'No title, detail or actions: the children fill the box, which takes className; title labels it',
      ),
      p('actions', 'ReactNode | (close) => ReactNode', 'Buttons at the end, the primary last'),
      p('children', 'ReactNode | (close) => ReactNode', 'Content under the detail'),
      p('onClose', '() => void', 'Called after it closes'),
      p('className', 'string', 'Class on the dialog element'),
    ],
    keys: keysOf<DialogProps>()(
      'title',
      'detail',
      'icon',
      'tone',
      'size',
      'alert',
      'modal',
      'bare',
      'actions',
      'children',
      'onClose',
      'className',
    ),
    variants: ['sm', 'md', 'alert with icon', 'bare', 'with a field', 'open'],
    do: 'A Dialog for a short form that must be finished before going on, with one primary action named by its verb',
    dont: 'A Dialog for something that fits in the page or a Popover, or one with three primary buttons',
  },
  {
    name: 'Popover',
    slug: 'popover',
    exports: ['Popover'],
    summary:
      'A non-modal box beside its trigger on the popover attribute: light dismiss, focus back on the trigger, placed with CSS anchor positioning (useAnchor when missing).',
    props: [
      p('trigger', '(props: PopoverTrigger) => ReactNode', 'Renders the button; spread the props on it'),
      p('label', 'string', 'Names the box (aria-label)'),
      p(
        'placement',
        "'bottom-start' | 'bottom-end' | 'top-start' | 'top-end'",
        'Side and alignment; flips when there is no room',
        "'bottom-start'",
      ),
      p('width', 'number', 'Width in px', '320'),
      p('inline', 'boolean', 'Shows it open in the page (docs)'),
      p('open', 'boolean', 'Open state (controlled)'),
      p('onOpenChange', '(open: boolean) => void', 'Called when it opens or closes'),
      p('children', 'ReactNode', 'The content'),
      p('className', 'string', 'Class on the box'),
    ],
    keys: keysOf<PopoverProps>()(
      'trigger',
      'label',
      'placement',
      'width',
      'inline',
      'open',
      'onOpenChange',
      'children',
      'className',
    ),
    variants: ['bottom-start', 'bottom-end', 'top-start', 'open (static)'],
    do: 'A Popover for a few filters that apply at once, closed by a press outside',
    dont: 'A Popover for a list of commands (a Menu) or a form with Save and Cancel (a Dialog)',
  },
  {
    name: 'Tooltip',
    slug: 'tooltip',
    exports: ['Tooltip'],
    summary:
      'A short label beside its trigger after 500ms of mouse hover, at once on keyboard focus; once one has shown, neighbours show at once for 300ms. In the top layer, placed from the trigger and flipped or clamped at the viewport edges. Esc hides it. Its text is wired to the child through aria-describedby. IconButton shows its label through it.',
    props: [
      p('text', 'string', 'One short line'),
      p('placement', "'top' | 'bottom'", 'Side of the trigger; flips when there is no room', "'top'"),
      p('describe', 'boolean', "Adds aria-describedby; off when the child's label already says it", 'true'),
      p('whenTruncated', 'boolean', "Shows only while the child's text is cut off (row labels)"),
      p('children', 'ReactElement', 'The one trigger element'),
    ],
    keys: keysOf<TooltipProps>()('text', 'placement', 'describe', 'whenTruncated', 'children'),
    variants: ['IconButton label', 'top', 'bottom', 'when truncated'],
    do: 'A Tooltip naming an icon-only button: "Copy link"',
    dont: 'A Tooltip holding the only copy of needed information, or a sentence of help text',
  },
  {
    name: 'Toast',
    slug: 'toast',
    exports: ['Toast', 'Toaster'],
    summary:
      'One short message at the bottom right after a change, with Undo when it can be taken back; raised with toast(text, { undo, action, tone }) and shown by the one Toaster in App inside a polite role="status" region.',
    props: [
      p('text', 'string', 'The message: what happened, in past tense'),
      p('tone', "'default' | 'ok' | 'err'", 'Adds a check or error icon', "'default'"),
      p('action', 'string', 'Action label, "Undo" for toast(text, { undo })'),
      p('onAction', '() => void', 'Runs the action'),
      p('inline', 'boolean', 'Shows it in the page flow (docs)'),
      p('id', 'number', 'Restarts the entry motion for a new toast'),
      p(
        'onHold',
        '(why: string, on: boolean) => void',
        'Called on hover and focus; Toaster passes holdToast so the timer stops meanwhile (and while the window is in the background)',
      ),
    ],
    keys: keysOf<ToastProps>()('text', 'tone', 'action', 'onAction', 'inline', 'id', 'onHold'),
    variants: ['live', 'with Undo', 'ok', 'err'],
    do: '"Task done" with Undo after a change that can be reversed',
    dont: 'A Toast for an error the user must act on, or a Confirm before a change Undo could take back',
  },
  {
    name: 'Tabs',
    slug: 'tabs',
    exports: ['Tabs', 'TabPanel'],
    summary:
      'A row of tabs switching views of one place: role="tablist", arrow keys, Home and End move and pick (useRovingFocus), one tab in the tab order. line is the quiet underline, bar the editor strip with close buttons. TabPanel takes the same id and is labelled by its tab.',
    props: [
      p(
        'items',
        'TabItem[]',
        'id, label, icon, title (tooltip, or the name of an icon-only tab), onClose, closeLabel, className',
      ),
      p('value', 'string | null', 'The picked tab'),
      p('onChange', '(id: string) => void', 'Called with the tab picked by press or arrow key'),
      p('label', 'string', 'Names the tablist'),
      p('variant', "'line' | 'bar'", 'Underline, or the editor strip', "'line'"),
      p('size', "'sm' | 'md'", 'Tab height (line): 28 or 35', "'md'"),
      p('id', 'string', 'Base for tab and panel ids; pass the same to TabPanel', 'useId()'),
      p('trailing', 'ReactNode', 'Tools after the tabs'),
      p('className', 'string', 'Class on the wrapper'),
    ],
    keys: keysOf<TabsProps>()('items', 'value', 'onChange', 'label', 'variant', 'size', 'id', 'trailing', 'className'),
    variants: ['line', 'line sm', 'bar with close', 'with panel'],
    do: 'Two to five Tabs with short nouns ("Open", "Done") over views of the same list',
    dont: 'Tabs as navigation between unrelated pages, or tabs that each run an action',
  },
  {
    name: 'Table',
    slug: 'table',
    exports: ['Table'],
    summary:
      'Rows and columns for numbers and short facts compared across rows: dividers only, the header semibold with no fill and sticky, numbers in tabular figures aligned to the end, sideways scroll when wide.',
    props: [
      p('columns', 'TableColumn[]', 'key, header, align (start, end, center), width (fit, fill), render(row)'),
      p('rows', 'R[]', 'The data'),
      p('rowKey', '(row, i) => string', 'Stable key per row', 'index'),
      p('label', 'string', 'Names the table (aria-label)'),
      p('size', "'sm' | 'md'", 'Text and cell padding', "'md'"),
      p('onRow', '(row) => void', 'Makes rows pressable'),
      p('empty', 'ReactNode', 'Shown in one cell when there are no rows'),
      p('className', 'string', 'Class on the scroll wrapper'),
    ],
    keys: keysOf<TableProps>()('columns', 'rows', 'rowKey', 'label', 'size', 'onRow', 'empty', 'className'),
    variants: ['md', 'sm', 'pressable', 'empty'],
    do: 'A Table for amounts per month, numbers aligned to the end',
    dont: 'A Table for a list of things with one title each (use Rows), or zebra fills and boxed cells',
  },
  {
    name: 'Avatar',
    slug: 'avatar',
    exports: ['Avatar'],
    summary:
      'A person: their picture, else up to two initials on their name hue (shared/text/nameHue, the same hue on Android). Round, sizes from the --avatar-* tokens.',
    props: [
      p('name', 'string', 'Full name; the initials, hue and accessible name'),
      p('src', 'string', 'Picture URL'),
      p('size', "'sm' | 'md' | 'lg'", '20, 28 or 40 px', "'md'"),
      p('className', 'string', 'Extra class'),
    ],
    keys: keysOf<AvatarProps>()('name', 'src', 'size', 'className'),
    variants: ['sm', 'md', 'lg', 'picture'],
    do: 'An Avatar sm before a name in a meeting row',
    dont: 'An Avatar as decoration with no person behind it, or coloured rings for status',
  },
  {
    name: 'Progress',
    slug: 'progress',
    exports: ['Progress'],
    summary:
      'A thin bar for work with a known end (role="progressbar" with aria-valuenow) or an indeterminate slide while the end is unknown.',
    props: [
      p('value', 'number', 'Done so far; leave out for indeterminate'),
      p('max', 'number', 'The end', '100'),
      p('label', 'string', 'Names the bar'),
      p('size', "'sm' | 'md'", '2 or 4 px tall', "'md'"),
      p('tone', "'accent' | 'ok' | 'neutral'", 'Bar colour', "'accent'"),
      p('className', 'string', 'Extra class'),
    ],
    keys: keysOf<ProgressProps>()('value', 'max', 'label', 'size', 'tone', 'className'),
    variants: ['determinate', 'sm', 'ok', 'neutral', 'indeterminate'],
    do: 'A Progress bar for an upload with its count beside it: "3 of 4"',
    dont: 'A Progress bar that sits at 99% or moves backwards, or one per row in a list',
  },
  {
    name: 'Spinner',
    slug: 'spinner',
    exports: ['Spinner'],
    summary:
      'A neutral spinner (--fg-muted, never the accent) for a short wait; still under reduced motion. Loading puts one above a line of text; with a label it is a status of its own.',
    props: [
      p('size', "'sm' | 'md'", '14 or 16 px', "'md'"),
      p('label', 'string', 'Announces it (role="status"); leave out when text beside it says it'),
      p('className', 'string', 'Extra class'),
    ],
    keys: keysOf<SpinnerProps>()('size', 'label', 'className'),
    variants: ['md', 'sm', 'Loading'],
    do: 'A Spinner sm in a button or row meta while one thing loads',
    dont: 'A Spinner centred on a pane or list (use LoadingBar), or a coloured one',
  },
  {
    name: 'ListRow',
    slug: 'listrow',
    exports: ['ListRow', 'RowList'],
    summary:
      'The design language list row: 22px (tree) or 28px (nav), square and full width. Twistie, a bare 16px icon, the label and a dimmed description on one line, and a 44px trailing slot that shows a badge or status at rest and actions on hover or keyboard focus in the same place. Hover is instant. RowList holds the rows: one tab stop, arrows, Home, End and type-ahead.',
    props: [
      p('size', "'tree' | 'nav'", '22px tree row or 28px nav row', "'tree'"),
      p('indent', 'number', 'Indent in 8px steps'),
      p('expanded', 'boolean', 'Shows a twistie, down when true; leave out for rows that do not fold'),
      p('icon', 'string | ReactNode', 'Codicon name or an icon element (16px, 8px gap to the label)'),
      p('label', 'ReactNode', 'The row text; truncates after the description'),
      p('description', 'ReactNode', 'Dimmed text after the label; truncates first'),
      p('trailing', 'ReactNode', 'Badge, status letter or counts shown at rest'),
      p('actions', 'ReactNode', 'IconButtons shown on hover or focus in place of trailing'),
      p(
        'menu',
        'ReactNode',
        'MenuItems: adds a More button to the actions and opens the same menu on right-click at the pointer',
      ),
      p('selected', 'boolean', 'Selected colour; accent-tinted while the list has focus'),
      p('tip', 'string', 'Full text for the tooltip when the label is cut off (defaults to a string label)'),
      p('href', 'string', 'Opens this link in a new tab on click (when there is no onClick)'),
      p('disabled', 'boolean', 'Dimmed, ignores clicks'),
      p('onClick', '(e: MouseEvent | KeyboardEvent) => void', 'Click, Enter or Space on the row'),
      p('ref', 'Ref<HTMLDivElement>', 'The row element, for focus'),
    ],
    keys: keysOf<ListRowProps, Omit<NativeDiv, 'onClick'>>()(
      'size',
      'indent',
      'expanded',
      'icon',
      'label',
      'description',
      'trailing',
      'actions',
      'menu',
      'selected',
      'tip',
      'href',
      'disabled',
      'onClick',
      'ref',
    ),
    variants: ['tree', 'nav', 'twistie and indent', 'trailing and actions', 'selected', 'truncation', 'keyboard'],
    do: 'One line per item: name, folder dimmed, status in the slot, actions on hover',
    dont: 'A coloured icon tile, a second line, or actions outside the row highlight',
  },
  {
    name: 'SectionHeader',
    slug: 'sectionheader',
    exports: ['SectionHeader'],
    summary:
      'A 22px uppercase 11px 600 header over a list: twistie, label, meta on the right, a count badge, and actions on hover or focus. Folds instantly.',
    props: [
      p('label', 'ReactNode', 'Section name, shown uppercase'),
      p('count', 'number | string', 'Count badge on the right'),
      p('meta', 'ReactNode', 'Always shown on the right before the count (branch, filter)'),
      p('actions', 'ReactNode', 'IconButtons shown on hover or focus'),
      p('open', 'boolean', 'Folded state, with onToggle'),
      p('onToggle', '() => void', 'Makes the label a button that folds the section'),
      p('className', 'string', 'Extra class on the header'),
    ],
    keys: keysOf<SectionHeaderProps>()('label', 'count', 'meta', 'actions', 'open', 'onToggle', 'className'),
    variants: ['plain', 'count', 'foldable', 'meta and actions'],
    do: 'One SectionHeader per group of ListRows: "Changes 3"',
    dont: 'A header with its own background or a box around the list',
  },
  {
    name: 'Button',
    slug: 'button',
    exports: ['Button', 'SplitButton', 'ShowAll', 'ShowToggle', 'Pressable'],
    summary:
      'The design language text button: primary (one per view), secondary or ghost; 26px with 12px text, or 22px small; hover fades in 100ms; disabled at 0.4; loading spins. SplitButton is a primary action with a Menu of related ones.',
    props: [
      p(
        'variant',
        "'primary' | 'secondary' | 'ghost' | 'danger'",
        'Filled accent, filled neutral, text only, or neutral with error text',
        "'secondary'",
      ),
      p('small', 'boolean', '22px high'),
      p('icon', 'string', 'Codicon before the label'),
      p('loading', 'boolean', 'Spinner in place of the icon; disabled while on'),
      p('href', 'string', 'Renders a link with the button look'),
      p('target', 'string', 'Link target; adds rel=noreferrer'),
      p('children', 'ReactNode', 'Label'),
    ],
    keys: keysOf<ButtonProps, Omit<ComponentPropsWithRef<'button'>, 'children'>>()(
      'variant',
      'small',
      'icon',
      'loading',
      'href',
      'target',
      'children',
    ),
    variants: ['primary', 'secondary', 'ghost', 'small', 'disabled', 'loading', 'split'],
    do: 'One primary Button per view; related actions in its SplitButton menu',
    dont: 'Two primary buttons side by side, or three buttons where one split button fits',
  },
  {
    name: 'IconButton',
    slug: 'iconbutton',
    exports: ['IconButton', 'CopyButton'],
    summary:
      'The design language icon button: a 16px codicon in a 20px box (rows) or 22px (toolbars), hover background fading in 100ms, pressed one step darker, disabled at 0.4, and its label always as the tooltip. CopyButton copies its text and shows a check labelled Copied for 1200ms instead of a toast.',
    props: [
      p('icon', 'string', 'Codicon name'),
      p('label', 'string', 'Accessible name and tooltip'),
      p('toolbar', 'boolean', '22px box for toolbars and headers'),
      p('on', 'boolean', 'Toggled on: accent glyph and aria-pressed'),
      p('spin', 'boolean', 'Spins the glyph'),
      p('href', 'string', 'Renders a link that opens in a new tab'),
    ],
    keys: keysOf<IconButtonProps, Omit<ComponentPropsWithRef<'button'>, 'children'>>()(
      'icon',
      'label',
      'toolbar',
      'on',
      'spin',
      'href',
    ),
    variants: ['row', 'toolbar', 'on', 'disabled', 'in a row', 'copy'],
    do: 'A grey glyph with a short title-case label: "Stage Changes"',
    dont: 'A coloured glyph, or an icon button whose meaning needs a sentence',
  },
  {
    name: 'SegmentedControl',
    slug: 'segmentedcontrol',
    exports: ['SegmentedControl'],
    summary:
      'One pick from 2 to 6 short options on a 26px track; the picked one sits on the thumb. A radiogroup with one tab stop: Left, Right, Home and End move and pick.',
    props: [
      p('label', 'string', 'Accessible name of the group'),
      p('options', 'SegmentOption[]', 'value, label and an optional dimmed count'),
      p('value', 'string', 'The picked value'),
      p('onChange', '(value) => void', 'Called with the new value on click or arrow key'),
      p('block', 'boolean', 'Fills the pane width on its inset, options sharing it evenly', 'false'),
      p('className', 'string', 'Extra class on the track'),
    ],
    keys: keysOf<SegmentedControlProps>()('label', 'options', 'value', 'onChange', 'block', 'className'),
    variants: ['plain', 'counts', 'focused'],
    do: 'A type or view switch with short labels: All, Tasks, Notes',
    dont: 'A segmented control for filters that combine (use FilterBar chips), or more than 6 options',
  },
  {
    name: 'FilterBar',
    slug: 'filterbar',
    exports: ['FilterBar', 'FilterChip', 'TokenField'],
    summary:
      'The one filter row: a SegmentedControl for the type, then toggle chips that show a check when on. FilterChip is one such chip on its own. TokenField is the search field beside it, showing the active filters as removable tokens instead of query words; splitFilters and joinFilters turn a query into tokens and text and back.',
    props: [
      p('type', '{ label, options, value, onChange }', 'The SegmentedControl in front of the chips'),
      p('filters', 'Filter[]', 'Toggle chips: key and label'),
      p('on', 'string[]', 'Keys of the chips that are on'),
      p('onToggle', '(key: string) => void', 'A chip was pressed'),
      p('label', 'string', 'Accessible name of the chip group', "'Filters'"),
      p('className', 'string', 'Extra class on the row'),
    ],
    keys: keysOf<FilterBarProps>()('type', 'filters', 'on', 'onToggle', 'label', 'className'),
    variants: ['type and chips', 'search with tokens', 'chips only'],
    do: 'One row: type first, then the chips; the search field shows "Due today" as a token',
    dont: 'Two rows of identical chips, or raw due:today is:open in the search text',
  },
];

export const docBySlug = (slug: string) => COMPONENTS.find((c) => c.slug === slug);
