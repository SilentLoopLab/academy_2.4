import { once } from 'node:events';

// Starts an app on a free port and returns a small client
export async function start(app) {
  const server = app.listen(0);
  await once(server, 'listening');
  const base = `http://localhost:${server.address().port}`;
  return {
    async request(path, options = {}) {
      // 1-second timeout: a request your framework never answers fails instead of hanging
      const res = await fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(1000), ...options });
      const text = await res.text();
      let json;
      try { json = JSON.parse(text); } catch { json = undefined; }
      return { status: res.status, headers: res.headers, text, json };
    },
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

export const jsonBody = (data) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof data === 'string' ? data : JSON.stringify(data),
});
