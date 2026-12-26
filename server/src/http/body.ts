import { readBytes, type Body } from '../../../shared/node/http.js';
import { keepPaste } from '../workspace/pastes.js';

export const savePaste = async (req: Body, name: string, dir?: string, keep = false) =>
  keepPaste(await readBytes(req, 100_000_000, 'Files over 100 MB cannot be attached'), name, dir, keep);
