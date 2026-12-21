// The marker an upload adds to a prompt: "[Image: path]" for an image type, else "[File: path]".
export const attachMark = (mime: string, path: string) => `[${mime.startsWith('image/') ? 'Image' : 'File'}: ${path}]`;
