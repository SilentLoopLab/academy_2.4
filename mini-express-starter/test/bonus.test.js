import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import miniExpress from '../lib/mini-express.js';
import { start } from './helpers.js';

describe('Bonus A: miniExpress.Router()', () => {
  let client;
  before(async () => {
    const router = miniExpress.Router();
    router.use((req, res, next) => { req.inRouter = true; next(); });
    router.get('/', (req, res) => res.json({ list: true, path: req.path }));
    router.get('/:id', (req, res) => res.json({ id: req.params.id, inRouter: req.inRouter }));
    const app = miniExpress();
    app.use('/api/notes', router);
    app.get('/other', (req, res) => res.json({ inRouter: req.inRouter ?? false }));
    client = await start(app);
  });
  after(() => client.close());

  it('routes inside a router are relative to the mount path', async () => {
    assert.deepEqual((await client.request('/api/notes')).json, { list: true, path: '/' });
    assert.deepEqual((await client.request('/api/notes/5')).json, { id: '5', inRouter: true });
  });
  it('router middleware does not run for other paths', async () => {
    assert.deepEqual((await client.request('/other')).json, { inRouter: false });
  });
  it('unmatched paths inside the mount still reach the 404', async () => {
    assert.equal((await client.request('/api/notes/5/x')).status, 404);
  });
});

describe('Bonus B: miniExpress.static()', () => {
  let client, dir;
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'mini-static-'));
    await writeFile(path.join(dir, 'index.html'), '<h1>Home</h1>');
    await writeFile(path.join(dir, 'site.css'), 'body{}');
    const app = miniExpress();
    app.use(miniExpress.static(dir));
    app.get('/api', (req, res) => res.json({ api: true }));
    client = await start(app);
  });
  after(async () => { await client.close(); await rm(dir, { recursive: true, force: true }); });

  it('serves files with the right Content-Type', async () => {
    const r = await client.request('/site.css');
    assert.equal(r.text, 'body{}');
    assert.match(r.headers.get('content-type'), /text\/css/);
  });
  it('serves index.html for /', async () => {
    assert.equal((await client.request('/')).text, '<h1>Home</h1>');
  });
  it('falls through to routes when no file matches', async () => {
    assert.deepEqual((await client.request('/api')).json, { api: true });
  });
  it('never leaves the folder (path traversal)', async () => {
    const r = await client.request('/..%2f..%2fetc%2fpasswd');
    assert.equal(r.status, 404);
  });
});

describe('Bonus C: res.redirect()', () => {
  it('sends the status and the Location header', async (t) => {
    const app = miniExpress();
    app.get('/old', (req, res) => res.redirect('/new', 301));
    app.get('/temp', (req, res) => res.redirect('/new'));
    const c = await start(app);
    t.after(() => c.close());
    const a = await c.request('/old');
    assert.equal(a.status, 301);
    assert.equal(a.headers.get('location'), '/new');
    assert.equal((await c.request('/temp')).status, 302);
  });
});
