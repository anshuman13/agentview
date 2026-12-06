import type {
  ChangeEvent,
  ClipboardEventHandler,
  ComponentPropsWithRef,
  FormEventHandler,
  KeyboardEventHandler,
  ReactEventHandler,
  ReactNode,
  Ref,
} from 'react';
import { useFieldIds } from './a11y';
import { Icon } from './Icon';
import { cx } from './util';

export type FieldSize = 'sm' | 'md' | 'lg';
export type ChoiceSize = 'sm' | 'md';

// The anatomy every field shares: label, control, hint and error. The error replaces the hint and is wired to the
// control through aria-describedby. group labels a fieldset-like group (RadioGroup) with a span instead of <label>.
export function FieldFrame({
  label,
  hint,
  error,
  controlId,
  labelId,
  hintId,
  errorId,
  group,
  disabled,
  className,
  children,
}: {
  label?: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  controlId?: string;
  labelId?: string;
  hintId?: string;
  errorId?: string;
  group?: boolean;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx(
        'ui-field',
        error != null && error !== false && 'ui-field-invalid',
        disabled && 'ui-field-disabled',
        className,
      )}
    >
      {label != null &&
        (group ? (
          <span className="ui-field-label" id={labelId}>
            {label}
          </span>
        ) : (
          <label className="ui-field-label" id={labelId} htmlFor={controlId}>
            {label}
          </label>
        ))}
      {children}
      {error != null && error !== false ? (
        <p className="ui-field-error" id={errorId}>
          {error}
        </p>
      ) : (
        hint != null &&
        hint !== false && (
          <p className="ui-field-hint" id={hintId}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

type Common = { label?: ReactNode; hint?: ReactNode; error?: ReactNode; invalid?: boolean };
const shown = (n: ReactNode) => n != null && n !== false && n !== '';

function useField({ id, hint, error, invalid }: { id?: string } & Common) {
  const ids = useFieldIds({ hint: shown(hint) && !shown(error), error: shown(error) });
  const controlId = id ?? ids.id;
  return { ...ids, controlId, labelId: `${ids.id}-label`, bad: invalid || shown(error) };
}

type TextFieldElement = HTMLInputElement & HTMLTextAreaElement;
type NativeText = Omit<
  ComponentPropsWithRef<'input'>,
  'size' | 'onChange' | 'onKeyDown' | 'onSelect' | 'onInput' | 'onPaste' | 'ref'
> & {
  onKeyDown?: KeyboardEventHandler<TextFieldElement>;
  onInput?: FormEventHandler<TextFieldElement>;
  onPaste?: ClipboardEventHandler<TextFieldElement>;
  onSelect?: ReactEventHandler<TextFieldElement>;
};

// A labelled text input, or a textarea with multiline. Placeholder is the hint for short fields; error marks it
// invalid and says why under it.
export function TextField({
  label,
  hint,
  error,
  invalid,
  size = 'md',
  multiline,
  rows = 3,
  bare,
  onChange,
  ref,
  id,
  className,
  disabled,
  readOnly,
  ...rest
}: Common & {
  size?: FieldSize;
  multiline?: boolean;
  bare?: boolean;
  rows?: number;
  onChange?: (e: ChangeEvent<TextFieldElement>) => void;
  ref?: Ref<HTMLInputElement> | Ref<HTMLTextAreaElement>;
} & NativeText) {
  const f = useField({ id, hint, error, invalid });
  const control = {
    id: f.controlId,
    className: cx('ui-control', 'ui-textfield', `ui-size-${size}`, multiline && 'ui-textfield-multi', 'ui-text'),
    'aria-invalid': f.bad || undefined,
    'aria-describedby': f.describedBy,
    disabled,
    readOnly,
    onChange,
    ref: ref as Ref<TextFieldElement>,
  };
  // bare: the control alone, for composers and inline editors whose container draws the field; className styles it.
  if (bare) {
    const own = { ...control, className: cx('ui-control-bare', className) };
    return multiline ? (
      <textarea {...(rest as ComponentPropsWithRef<'textarea'>)} {...own} rows={rows} />
    ) : (
      <input {...(rest as ComponentPropsWithRef<'input'>)} {...own} />
    );
  }
  return (
    <FieldFrame
      label={label}
      hint={hint}
      error={error}
      controlId={f.controlId}
      labelId={f.labelId}
      hintId={f.hintId}
      errorId={f.errorId}
      disabled={disabled}
      className={className}
    >
      {multiline ? (
        <textarea {...(rest as ComponentPropsWithRef<'textarea'>)} {...control} rows={rows} />
      ) : (
        <input {...(rest as ComponentPropsWithRef<'input'>)} {...control} />
      )}
    </FieldFrame>
  );
}

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };
type NativeSelect = Omit<ComponentPropsWithRef<'select'>, 'size'>;

// A native select (best on phones) with the field look and a chevron; options or <option> children.
export function Select({
  label,
  hint,
  error,
  invalid,
  size = 'md',
  options,
  bare,
  id,
  className,
  disabled,
  children,
  ...rest
}: Common & {
  size?: FieldSize;
  options?: SelectOption[];
  bare?: boolean;
} & NativeSelect) {
  const f = useField({ id, hint, error, invalid });
  const opts = (
    <>
      {options?.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
      {children}
    </>
  );
  // bare: the native select alone, styled by className (a chip or an inline filter).
  if (bare)
    return (
      <select
        {...rest}
        id={f.controlId}
        className={cx('ui-control-bare', className)}
        disabled={disabled}
        aria-invalid={f.bad || undefined}
        aria-describedby={f.describedBy}
      >
        {opts}
      </select>
    );
  return (
    <FieldFrame
      label={label}
      hint={hint}
      error={error}
      controlId={f.controlId}
      labelId={f.labelId}
      hintId={f.hintId}
      errorId={f.errorId}
      disabled={disabled}
      className={className}
    >
      <span className={cx('ui-select', `ui-size-${size}`)}>
        <select
          {...rest}
          id={f.controlId}
          className="ui-control"
          disabled={disabled}
          aria-invalid={f.bad || undefined}
          aria-describedby={f.describedBy}
        >
          {opts}
        </select>
        <Icon name="chevron-down" small />
      </span>
    </FieldFrame>
  );
}

type NativeCheck = Omit<ComponentPropsWithRef<'input'>, 'size' | 'type'>;

function Choice({
  kind,
  label,
  hint,
  error,
  invalid,
  size = 'md',
  id,
  className,
  disabled,
  ...rest
}: Common & { kind: 'checkbox' | 'switch' | 'radio'; size?: ChoiceSize } & NativeCheck) {
  const f = useField({ id, hint, error, invalid });
  const sw = kind === 'switch';
  return (
    <div
      className={cx('ui-choice', `ui-choice-${kind}`, `ui-size-${size}`, disabled && 'ui-field-disabled', className)}
    >
      <label className="ui-choice-row">
        <input
          {...rest}
          id={f.controlId}
          type={kind === 'radio' ? 'radio' : 'checkbox'}
          className="ui-choice-input"
          disabled={disabled}
          {...(sw && { role: 'switch', 'aria-checked': !!(rest.checked ?? rest.defaultChecked) })}
          aria-invalid={f.bad || undefined}
          aria-describedby={f.describedBy}
        />
        {label != null && <span className="ui-choice-label">{label}</span>}
      </label>
      {shown(error) ? (
        <p className="ui-field-error" id={f.errorId}>
          {error}
        </p>
      ) : (
        shown(hint) && (
          <p className="ui-field-hint" id={f.hintId}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

// A checkbox for a yes/no that is saved with the form, or for picking several items from a list.
export function Checkbox(props: Common & { size?: ChoiceSize } & NativeCheck) {
  return <Choice kind="checkbox" {...props} />;
}

// An on/off setting that applies at once (a checkbox with role="switch"). Only for on/off, never for a choice.
export function Switch(props: Common & { size?: ChoiceSize } & NativeCheck) {
  return <Choice kind="switch" {...props} />;
}

// One radio; inside a RadioGroup the group sets name, checked and onChange.
export function Radio(props: Common & { size?: ChoiceSize } & NativeCheck) {
  return <Choice kind="radio" {...props} />;
}

export type RadioOption = { value: string; label: ReactNode; hint?: ReactNode; disabled?: boolean };

// One pick from 2 to 7 options shown at once (more is a Select; 2 to 5 short ones can be Chips). Native radios with
// one name, so arrow keys move and select within the group.
export function RadioGroup({
  label,
  hint,
  error,
  invalid,
  size = 'md',
  name,
  value,
  defaultValue,
  options,
  onChange,
  disabled,
  inline,
  className,
}: Common & {
  size?: ChoiceSize;
  name: string;
  value?: string;
  defaultValue?: string;
  options: RadioOption[];
  onChange?: (value: string) => void;
  disabled?: boolean;
  inline?: boolean;
  className?: string;
}) {
  const f = useField({ hint, error, invalid });
  return (
    <FieldFrame
      label={label}
      hint={hint}
      error={error}
      labelId={f.labelId}
      hintId={f.hintId}
      errorId={f.errorId}
      group
      disabled={disabled}
      className={className}
    >
      <div
        role="radiogroup"
        className={cx('ui-radiogroup', inline && 'ui-radiogroup-inline')}
        aria-labelledby={label != null ? f.labelId : undefined}
        aria-describedby={f.describedBy}
        aria-invalid={f.bad || undefined}
        aria-disabled={disabled || undefined}
      >
        {options.map((o) => (
          <Radio
            key={o.value}
            name={name}
            value={o.value}
            label={o.label}
            hint={o.hint}
            size={size}
            disabled={disabled || o.disabled}
            {...(value !== undefined ? { checked: value === o.value } : { defaultChecked: defaultValue === o.value })}
            onChange={(e) => {
              if (e.currentTarget.checked) onChange?.(o.value);
            }}
          />
        ))}
      </div>
    </FieldFrame>
  );
}
