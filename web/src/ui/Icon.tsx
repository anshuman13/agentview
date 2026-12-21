import { LINE_ICONS } from '../../../shared/text/lineIcons';

export function Icon({ name, small, spin, color }: { name: string; small?: boolean; spin?: boolean; color?: string }) {
  const line = LINE_ICONS[name];
  const cls = `codicon codicon-${name} icon${small ? ' small' : ''}${spin ? ' codicon-modifier-spin' : ''}`;
  if (line) {
    return (
      <i aria-hidden className={`${cls} line-icon`} style={color ? { color } : undefined}>
        <svg
          viewBox="0 0 20 20"
          width="1em"
          height="1em"
          fill={line.fill ? 'currentColor' : 'none'}
          stroke={line.fill ? 'none' : 'currentColor'}
        >
          <path d={line.d} />
        </svg>
      </i>
    );
  }
  return <i aria-hidden className={cls} style={color ? { color } : undefined} />;
}

// Icon's markup as an HTML string, for buttons built in rendered markdown.
export function iconHtml(name: string) {
  const line = LINE_ICONS[name];
  const cls = `codicon codicon-${name} icon`;
  if (!line) return `<i aria-hidden="true" class="${cls}"></i>`;
  const paint = line.fill ? 'fill="currentColor" stroke="none"' : 'fill="none" stroke="currentColor"';
  return `<i aria-hidden="true" class="${cls} line-icon"><svg viewBox="0 0 20 20" width="1em" height="1em" ${paint}><path d="${line.d}"></path></svg></i>`;
}

// A filled 16px icon from path data, for coloured glyphs such as file-type icons; a dim path is drawn at 60%.
export function PathIcon({
  viewBox,
  paths,
  color,
  className,
}: {
  viewBox: string;
  paths: { d: string; dim?: boolean }[];
  color: string;
  className?: string;
}) {
  return (
    <svg
      className={`icon${className ? ` ${className}` : ''}`}
      viewBox={viewBox}
      width="16"
      height="16"
      fill={color}
      aria-hidden
    >
      {paths.map((p) => (
        <path key={p.d} d={p.d} opacity={p.dim ? 0.6 : undefined} />
      ))}
    </svg>
  );
}
