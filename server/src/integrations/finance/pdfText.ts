import { BadRequest } from '../../../../shared/node/http.js';

// Opens a PDF in memory with the given password and joins its text items into lines the way pdf.js marks line ends.
export async function pdfText(data: Uint8Array, password: string): Promise<string> {
  const { getDocument, PasswordResponses } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data, password, verbosity: 0 });
  const doc = await task.promise.catch((e: { name?: string; code?: number }) => {
    if (e?.name === 'PasswordException')
      throw new BadRequest(
        e.code === PasswordResponses.NEED_PASSWORD ? 'The PDF needs a password' : 'Wrong PDF password',
      );
    throw new BadRequest('Could not read the PDF');
  });
  try {
    let text = '';
    for (let n = 1; n <= doc.numPages; n++) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      for (const it of items) if ('str' in it) text += it.str + (it.hasEOL ? '\n' : '');
      text += '\n';
    }
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .join('\n');
  } finally {
    await task.destroy();
  }
}
