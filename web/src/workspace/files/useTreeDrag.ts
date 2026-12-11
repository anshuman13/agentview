import { type DragEvent, useState } from 'react';
import { underPath } from '../editor/tabs/tabs';
import { parentOf, type Row } from './useFileTree';

// The folder a drop on row lands in: a folder row itself, a file row's folder, '' (the root) off the rows.
const dropDir = (r: Row | null) => (!r ? '' : r.dir ? r.path : parentOf(r.path));
const canMove = (from: string, dir: string) => parentOf(from) !== dir && !underPath(dir, from);

// The drag data type for a repo path, read by Markdown buffers to insert a link.
export const PATH_DRAG = 'application/x-agentview-path';

// Drag and drop of Explorer rows into folders; Esc cancels the drag, a folder never drops into itself.
export function useTreeDrag(onMove: (from: string, dir: string) => void) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const end = () => {
    setDrag(null);
    setOver(null);
  };
  const dropProps = (r: Row | null) => {
    const dir = dropDir(r);
    return {
      onDragOver: (e: DragEvent) => {
        if (!drag) return;
        e.stopPropagation();
        const ok = canMove(drag, dir);
        if (ok) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }
        setOver(ok ? dir : null);
      },
      onDrop: (e: DragEvent) => {
        if (!drag || !canMove(drag, dir)) return;
        e.preventDefault();
        e.stopPropagation();
        end();
        onMove(drag, dir);
      },
    };
  };
  const rowProps = (r: Row) => ({
    ...dropProps(r),
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', r.path);
      e.dataTransfer.setData(PATH_DRAG, r.path);
      setDrag(r.path);
    },
    onDragEnd: end,
  });
  return { over, rowProps, treeProps: dropProps(null) };
}
