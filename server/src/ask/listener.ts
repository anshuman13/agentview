import type { Server } from 'bun';
import { log } from '../log.js';
import type { AskConn } from './handler.js';

type AskHandle = (req: Request, conn: AskConn) => Promise<Response>;

const notFound = () => Response.json({ error: 'Not found' }, { status: 404 });

// Serves POST /api/ask on 127.0.0.1 only. It never goes through listenOn, so no setting can bind it to `::`, 0.0.0.0
// or a NetBird address. A taken port is a log line and null, never a crash.
export function startAskListener(
  port: number,
  handle: AskHandle,
  write = (m: string) => log('ask', m),
): Server<undefined> | null {
  try {
    return Bun.serve({
      hostname: '127.0.0.1',
      port,
      idleTimeout: 255,
      fetch(req, server) {
        if (new URL(req.url).pathname !== '/api/ask') return notFound();
        if (req.method !== 'POST') return Response.json({ error: 'Use POST' }, { status: 405 });
        // timeoutSec may reach 300 s, past idleTimeout; the handler's own timer ends the request.
        server.timeout(req, 0);
        return handle(req, { remote: server.requestIP(req)?.address ?? '', port: server.port ?? port });
      },
      error: (err) => Response.json({ error: err.message }, { status: 500 }),
    });
  } catch {
    write(`port ${port} in use, ask endpoint off`);
    return null;
  }
}
