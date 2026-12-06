import { useEffect, useState } from 'react';
import { diagramEditPrompt } from '../../../../../shared/text/diagram';
import { showChat } from '../../../ui/util';
import { insertText } from '../../chatActions';
import { diagramEdited } from './diagramLogic';

const PREVIEW_MS = 300;

export function useDiagramEditor(before: string, onClose: () => void) {
  const [text, setText] = useState(before);
  const [preview, setPreview] = useState(before);
  useEffect(() => {
    const t = setTimeout(() => setPreview(text), PREVIEW_MS);
    return () => clearTimeout(t);
  }, [text]);
  const canSend = diagramEdited(before, text);
  const send = () => {
    if (!canSend) return;
    onClose();
    showChat();
    insertText(diagramEditPrompt(before, text));
  };
  return { text, setText, preview, canSend, send };
}
