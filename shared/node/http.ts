// Request helpers the server and the hub share: error classes a route throws and body readers.
export class BadRequest extends Error {
  status = 400;
}

export class NotFound extends Error {
  status = 404;
}

export function parseObject(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new BadRequest('Request body is not valid JSON');
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadRequest('Request body must be a JSON object');
  return v as Record<string, unknown>;
}

// A fetch Request, or a Node request stream (the hub still serves with node:http).
export type Body = Request | AsyncIterable<Uint8Array>;

export async function readBytes(req: Body, max: number, tooBig: string) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req instanceof Request ? (req.body ?? []) : req) {
    size += chunk.length;
    if (size > max) throw new BadRequest(tooBig);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readBody(req: Body, max = 1_000_000) {
  return (await readBytes(req, max, 'Request body too large')).toString('utf8');
}
