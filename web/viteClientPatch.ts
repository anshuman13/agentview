// Vite's client reloads the page once the server is back after a lost connection; this rewrite makes it reload only
// when a watched file changed since. Whitespace-agnostic, as Vite 7 indents its client with tabs. Returns undefined
// when Vite renamed these lines; viteClientPatch.test.ts runs it on the installed client so a bump fails the check.
export function patchViteClient(code: string): string | undefined {
  const reload = /await waitForSuccessfulPing\(url\.href\);\s*location\.reload\(\);/;
  const socket = /const socket = payload\.data\.webSocket;/;
  if (!reload.test(code) || !socket.test(code)) return;
  return (
    code
      .replace(reload, 'await waitForSuccessfulPing(url.href);\nawait reloadWhenChanged(lostAt);')
      .replace(socket, 'const lostAt = Date.now() - 5e3;\nconst socket = payload.data.webSocket;') +
    `
async function reloadWhenChanged(since) {
  while (true) {
    const changed = Number(await fetch("/__changed").then((r) => r.text()).catch(() => 0));
    if (changed > since) return location.reload();
    await new Promise((resolve) => setTimeout(resolve, 10e3));
  }
}
`
  );
}
