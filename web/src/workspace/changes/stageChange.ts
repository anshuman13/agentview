import { errText } from '../../../../shared/util';
import { toast } from '../../ui';
import { postGit } from '../fileApi';
import { fetchRevFile } from '../graph/gitApi';
import { refresh } from './gitStatus';
import { indexBlock, revertBlock, stageBlock, stagedBlock } from './revertBlock';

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
