import { IconButton, Tooltip } from '../../ui';
import { Icon } from '../../ui/Icon';
import { markChip } from './composerLogic';
import { elementChip, type PickedElement } from '../../../../shared/chat/elementPick';
import { commentChip, type LineComment } from '../../../../shared/text/lineComment';

type Props = {
  marks: string[];
  remove: (i: number) => void;
  elements: PickedElement[];
  drop: (i: number) => void;
  comments: LineComment[];
  dropComment: (i: number) => void;
};

// One attachment in the composer, after Claude desktop's chip: icon and name on one line, the name cut at the end
// with the full text in a tooltip, and a 20px remove button.
function AttachmentChip({
  icon,
  name,
  full,
  label,
  onRemove,
  code,
}: {
  icon: string;
  name: string;
  full: string;
  label: string;
  onRemove: () => void;
  code?: boolean;
}) {
  return (
    <span className="cp-chip">
      <Icon name={icon} />
      <Tooltip text={full} whenTruncated={full === name}>
        <span className={code ? 'cp-chip-name code' : 'cp-chip-name'}>{name}</span>
      </Tooltip>
      <IconButton icon="close" label={label} onClick={onRemove} />
    </span>
  );
}

// A picked page element: hovering or focusing the chip shows the crop of the page, the selector and the text.
function ElementChip({ el, drop }: { el: PickedElement; drop: () => void }) {
  const name = elementChip(el);
  return (
    <span className="cp-el">
      <AttachmentChip icon="inspect" name={name} full={name} label={`Remove element ${name}`} onRemove={drop} code />
      <span className="cp-el-card" role="tooltip">
        {el.shot && <img src={`data:image/jpeg;base64,${el.shot}`} alt="" />}
        <code>{el.selector}</code>
        {el.text && <span>{el.text.slice(0, 200)}</span>}
      </span>
    </span>
  );
}

export function AttachmentsBar({ marks, remove, elements, drop, comments, dropComment }: Props) {
  if (marks.length === 0 && elements.length === 0 && comments.length === 0) return null;
  return (
    <div className="cp-uses">
      {elements.map((el, i) => (
        <ElementChip key={`el${i}${el.selector}`} el={el} drop={() => drop(i)} />
      ))}
      {comments.map((c, i) => (
        <AttachmentChip
          key={`c${i}${c.path}${c.line}`}
          icon="comment"
          name={commentChip(c)}
          full={c.text}
          label={`Remove comment on ${c.path}:${c.line}`}
          onRemove={() => dropComment(i)}
        />
      ))}
      {marks.map((m, i) => {
        const { kind, path, name } = markChip(m);
        return (
          <AttachmentChip
            key={`${i}${m}`}
            icon={kind === 'Image' ? 'file-media' : 'file'}
            name={name}
            full={path}
            label={`Remove ${kind.toLowerCase()} ${name}`}
            onRemove={() => remove(i)}
          />
        );
      })}
    </div>
  );
}
