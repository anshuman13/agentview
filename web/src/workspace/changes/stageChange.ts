import { errText } from '../../../../shared/util';
import { toast } from '../../ui';
import { postGit } from '../fileApi';
import { fetchRevFile } from '../graph/gitApi';
import { refresh } from './gitStatus';
import {
  applyLines,
  indexBlock,
  type LineSpan,
  mapLines,
  revertBlock,
  revertLines,
  stageBlock,
  stagedBlock,
} from './revertBlock';

// Stage change block `block` of HEAD against the working text: the index text with only that block applied.
export async function stageChange(path: string, head: string, work: string, block: number) {
  try {
    const index = await fetchRevFile('INDEX', path);
    if (!index.exists || index.binary) throw new Error(`${path} is not tracked: stage the whole file`);
    const k = indexBlock(head, index.content, work, block);
    if (k < 0) {
      toast('This change is already staged');
      return;
    }
    await postGit('stage-hunk', { path, content: stageBlock(index.content, work, k) });
    toast('Change staged', { tone: 'ok' });
  } catch (err) {
    toast(errText(err), { tone: 'err' });
  } finally {
    void refresh();
  }
}

// Unstage the staged part of change block `block` of HEAD against the working text: that block of the index put back.
export async function unstageChange(path: string, head: string, work: string, block: number) {
  try {
    const index = await fetchRevFile('INDEX', path);
    if (!index.exists || index.binary) throw new Error(`${path} is not staged`);
    const k = stagedBlock(head, index.content, work, block);
    if (k < 0) {
      toast('This change is not staged');
      return;
    }
    await postGit('unstage-hunk', { path, content: revertBlock(head, index.content, k) });
    toast('Change unstaged', { tone: 'ok' });
  } catch (err) {
    toast(errText(err), { tone: 'err' });
  } finally {
    void refresh();
  }
}

// Stage Selected Ranges: the index text with the working changes on the selected lines applied.
export async function stageLines(path: string, work: string, spans: LineSpan[]) {
  try {
    const index = await fetchRevFile('INDEX', path);
    if (!index.exists || index.binary) throw new Error(`${path} is not tracked: stage the whole file`);
    const content = applyLines(index.content, work, spans);
    if (content === index.content) {
      toast('No unstaged change in the selection');
      return;
    }
    await postGit('stage-hunk', { path, content });
    toast('Selected lines staged', { tone: 'ok' });
  } catch (err) {
    toast(errText(err), { tone: 'err' });
  } finally {
    void refresh();
  }
}

// Unstage Selected Ranges: the staged changes on the selected working lines taken back out of the index.
export async function unstageLines(path: string, head: string, work: string, spans: LineSpan[]) {
  try {
    const index = await fetchRevFile('INDEX', path);
    if (!index.exists || index.binary) throw new Error(`${path} is not staged`);
    const content = revertLines(head, index.content, mapLines(index.content, work, spans));
    if (content === index.content) {
      toast('No staged change in the selection');
      return;
    }
    await postGit('unstage-hunk', { path, content });
    toast('Selected lines unstaged', { tone: 'ok' });
  } catch (err) {
    toast(errText(err), { tone: 'err' });
  } finally {
    void refresh();
  }
}
