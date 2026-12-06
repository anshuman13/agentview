// SR-08: measures the agent host's memory while the API server is stopped during a streaming turn, in a sandbox made
// by sandbox.sh. No model is called: a fake Anthropic API streams text, and the sandbox points the CLI at it.
//   bun scripts/audit/stall.ts api <port>                               the fake API (start it before sandbox.sh)
//   bun scripts/audit/stall.ts run <server url> <server pid> <host pid>  start a turn, stop the server for 60 s, log RSS
// Run the sandbox with ANTHROPIC_BASE_URL=http://127.0.0.1:<port> and ANTHROPIC_API_KEY=x exported.
const [mode, a2, a3, a4] = process.argv.slice(2);
const MARK = 'SR08STREAM';

function sse(long: boolean) {
  const enc = new TextEncoder();
  const ev = (type: string, data: object) =>
    enc.encode(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const chunk = 'x'.repeat(1000);
  return new ReadableStream<Uint8Array>({
    async start(c) {
      c.enqueue(
        ev('message_start', {
          message: {
            id: 'msg_sr08',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-4-5',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        }),
      );
      c.enqueue(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }));
      // About 100 KB/s for 150 s on the turn being measured; a short answer for anything else the CLI asks.
      const end = Date.now() + (long ? 150_000 : 0);
      do {
        try {
          c.enqueue(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: long ? chunk : 'ok' } }));
        } catch {
          return;
        }
        if (long) await Bun.sleep(10);
      } while (Date.now() < end);
      c.enqueue(ev('content_block_stop', { index: 0 }));
      c.enqueue(
        ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }),
      );
      c.enqueue(ev('message_stop', {}));
      c.close();
    },
  });
}

if (mode === 'api') {
  Bun.serve({
    port: Number(a2),
    hostname: '127.0.0.1',
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body = req.method === 'POST' ? await req.text() : '';
      if (url.pathname.endsWith('/count_tokens')) return Response.json({ input_tokens: 1 });
      if (!url.pathname.endsWith('/v1/messages')) return Response.json({});
      const long = body.includes(MARK) && !body.includes('"max_tokens":1,');
      console.log(new Date().toISOString(), 'messages', long ? 'long' : 'short');
      if (!JSON.parse(body).stream) {
        return Response.json({
          id: 'msg_sr08',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-5',
          content: [{ type: 'text', text: 'ok' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        });
      }
      return new Response(sse(long), { headers: { 'content-type': 'text/event-stream' } });
    },
  });
  console.log(`fake API on ${a2}`);
} else if (mode === 'run' && a2) {
  const base = a2;
  if (/:(7777|7790)\b/.test(base)) throw new Error('refusing a live port');
  const server = Number(a3);
  const host = Number(a4);
  const rss = () => {
    const out = Bun.spawnSync(['ps', '-o', 'rss=', '-p', String(host)])
      .stdout.toString()
      .trim();
    return Math.round(Number(out) / 1024);
  };
  const t0 = Date.now();
  const log = (phase: string) => console.log(`${Math.round((Date.now() - t0) / 1000)}s\t${phase}\t${rss()} MB`);
  const cid = 'sr08';
  const events = await fetch(`${base}/api/events?cid=${cid}&chat=`);
  // Keep reading the stream so the server is a viewer and sends the turn to it.
  const reader = events.body?.getReader();
  if (!reader) throw new Error('no event stream');
  void (async () => {
    while (!(await reader.read()).done);
  })().catch((err) => console.error('events:', err));
  await fetch(`${base}/api/cmd?cid=${cid}`, {
    method: 'POST',
    body: JSON.stringify({ type: 'new_session', text: `Reply with anything. ${MARK}` }),
  });
  log('sent');
  for (let i = 0; i < 4; i++) {
    await Bun.sleep(5000);
    log('before');
  }
  process.kill(server, 'SIGSTOP');
  for (let i = 0; i < 12; i++) {
    await Bun.sleep(5000);
    log('stopped');
  }
  process.kill(server, 'SIGCONT');
  for (let i = 0; i < 6; i++) {
    await Bun.sleep(5000);
    log('after');
  }
  process.exit(0);
} else {
  throw new Error('usage: stall.ts api <port> | run <server url> <server pid> <host pid>');
}
