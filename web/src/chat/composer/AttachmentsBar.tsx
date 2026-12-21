import { Token } from '../../ui';
import { markChip } from './composerLogic';
import { commentChip, type LineComment } from '../../../../shared/text/lineComment';

type Props = {
  marks: string[];
  remove: (i: number) => void;
  comments: LineComment[];
  dropComment: (i: number) => void;
};

export function AttachmentsBar({ marks, remove, comments, dropComment }: Props) {
  if (marks.length === 0 && comments.length === 0) return null;
  return (
    <div className="cp-uses">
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
