import { Token } from '../../ui';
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

// A picked page element: hovering or focusing the chip shows the crop of the page, the selector and the text.
function ElementChip({ el, drop }: { el: PickedElement; drop: () => void }) {
  const name = elementChip(el);
  return (
    <span className="cp-el">
      <Token icon="inspect" label={name} removeLabel={`Remove element ${name}`} onRemove={drop} code />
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
        // biome-ignore lint/suspicious/noArrayIndexKey: chips hold no state; the key also carries the selector, so a removal never reuses a row
        <ElementChip key={`el${i}${el.selector}`} el={el} drop={() => drop(i)} />
      ))}
      {comments.map((c, i) => (
        <Token
          // biome-ignore lint/suspicious/noArrayIndexKey: chips hold no state; the key also carries the path and line, so a removal never reuses a row
          key={`c${i}${c.path}${c.line}`}
          icon="comment"
          label={commentChip(c)}
          title={c.text}
          removeLabel={`Remove comment on ${c.path}:${c.line}`}
          onRemove={() => dropComment(i)}
        />
      ))}
      {marks.map((m, i) => {
        const { kind, path, name } = markChip(m);
        return (
          <Token
            // biome-ignore lint/suspicious/noArrayIndexKey: chips hold no state; the key also carries the mark, so a removal never reuses a row
            key={`${i}${m}`}
            icon={kind === 'Image' ? 'file-media' : 'file'}
            label={name}
            title={path}
            removeLabel={`Remove ${kind.toLowerCase()} ${name}`}
            onRemove={() => remove(i)}
          />
        );
      })}
    </div>
  );
}
