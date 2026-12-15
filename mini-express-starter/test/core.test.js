import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import miniExpress from '../lib/mini-express.js';
import { start, jsonBody } from './helpers.js';

describe('Level 1: app, listen and response helpers', () => {
  let client;
  before(async () => {
    const app = miniExpress();
    app.get('/text', (req, res) => res.send('Hello'));
    app.get('/object', (req, res) => res.send({ a: 1 }));
    app.get('/json', (req, res) => res.status(201).json({ ok: true }));
    app.get('/armenian', (req, res) => res.json({ city: 'Երևան' }));
    app.get('/header', (req, res) => res.set('X-Course', '2.4').send('ok'));
    client = await start(app);
  });
  after(() => client.close());

  it('res.send(string) sends HTML with status 200', async () => {
    const r = await client.request('/text');
    assert.equal(r.status, 200);
    assert.equal(r.text, 'Hello');
    assert.match(r.headers.get('content-type'), /text\/html/);
  });
  it('res.send(object) sends JSON', async () => {
    const r = await client.request('/object');
    assert.deepEqual(r.json, { a: 1 });
    assert.match(r.headers.get('content-type'), /application\/json/);
  });
  it('res.status() is chainable and res.json() sets the status', async () => {
    const r = await client.request('/json');
    assert.equal(r.status, 201);
    assert.deepEqual(r.json, { ok: true });
  });
  it('Content-Length counts bytes, not characters', async () => {
    const r = await client.request('/armenian');
    assert.equal(Number(r.headers.get('content-length')), Buffer.byteLength(r.text));
    assert.equal(r.json.city, 'Երևան');
  });
  it('res.set() sets a header and is chainable', async () => {
    const r = await client.request('/header');
    assert.equal(r.headers.get('x-course'), '2.4');
  });
});

describe('Level 2: routing, params and query', () => {
  let client;
  before(async () => {
    const app = miniExpress();
    app.get('/notes', (req, res) => res.json({ route: 'list', query: req.query }));
    app.post('/notes', (req, res) => res.status(201).json({ route: 'create' }));
    app.get('/notes/:id', (req, res) => res.json({ route: 'one', params: req.params }));
    app.delete('/notes/:id', (req, res) => res.json({ route: 'delete', id: req.params.id }));
    app.get('/users/:userId/books/:bookId', (req, res) => res.json(req.params));
    client = await start(app);
  });
  after(() => client.close());

  it('matches method and path', async () => {
    assert.equal((await client.request('/notes')).json.route, 'list');
    assert.equal((await client.request('/notes', { method: 'POST' })).status, 201);
  });
  it('fills req.params with strings', async () => {
    const r = await client.request('/notes/42');
    assert.deepEqual(r.json, { route: 'one', params: { id: '42' } });
  });
  it('supports several params', async () => {
    const r = await client.request('/users/7/books/9');
    assert.deepEqual(r.json, { userId: '7', bookId: '9' });
  });
  it('parses the query string; repeated keys become arrays', async () => {
    const r = await client.request('/notes?search=http&tag=a&tag=b');
    assert.deepEqual(r.json.query, { search: 'http', tag: ['a', 'b'] });
  });
  it('the query string does not break route matching', async () => {
    assert.equal((await client.request('/notes/5?x=1')).json.route, 'one');
  });
  it('a different method on the same path is a different route', async () => {
    assert.deepEqual((await client.request('/notes/3', { method: 'DELETE' })).json, { route: 'delete', id: '3' });
  });
  it('unknown routes get a JSON 404', async () => {
    const r = await client.request('/nope');
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'Cannot GET /nope' });
  });
  it('a matching path with the wrong method is also 404', async () => {
    const r = await client.request('/notes', { method: 'PUT' });
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'Cannot PUT /notes' });
  });
  it('extra segments do not match a route', async () => {
    assert.equal((await client.request('/notes/1/extra')).status, 404);
  });
});

describe('Level 3: middleware chain and next()', () => {
  let client;
  before(async () => {
    const app = miniExpress();
    app.use((req, res, next) => { req.log = ['A']; next(); });
    app.use('/api', (req, res, next) => { req.log.push('B'); next(); });
    app.get('/api/items', (req, res, next) => { req.log.push('C'); next(); },
      (req, res) => { req.log.push('D'); res.json(req.log); });
    app.get('/plain', (req, res) => res.json(req.log));
    app.get('/stop', (req, res) => res.send('first'));
    app.get('/stop', (req, res) => res.send('second'));
    app.use((req, res, next) => { res.set('X-Last', 'yes'); next(); });
    client = await start(app);
  });
  after(() => client.close());

  it('runs middleware and handlers in registration order', async () => {
    assert.deepEqual((await client.request('/api/items')).json, ['A', 'B', 'C', 'D']);
  });
  it('app.use(path) only runs for matching prefixes', async () => {
    assert.deepEqual((await client.request('/plain')).json, ['A']);
  });
  it('the prefix matches whole segments only (/apiary is not /api)', async (t) => {
    const app = miniExpress();
    app.use('/api', (req, res) => res.send('api'));
    app.get('/apiary', (req, res) => res.send('apiary'));
    const c = await start(app);
    t.after(() => c.close());
    assert.equal((await c.request('/apiary')).text, 'apiary');
  });
  it('a handler that responds without next() stops the chain', async () => {
    assert.equal((await client.request('/stop')).text, 'first');
  });
  it('middleware after the routes still runs when no route answered', async () => {
    const r = await client.request('/unknown');
    assert.equal(r.status, 404);
    assert.equal(r.headers.get('x-last'), 'yes');
  });
});

describe('Level 4: errors', () => {
  let client;
  const errorHandler = (err, req, res, next) => res.status(err.status ?? 500).json({ handled: err.message });
  before(async () => {
    const app = miniExpress();
    app.get('/next-error', (req, res, next) => next(Object.assign(new Error('bad input'), { status: 400 })));
    app.get('/throw', () => { throw new Error('sync boom'); });
    app.get('/async', async () => { await new Promise((r) => setTimeout(r, 5)); throw new Error('async boom'); });
    app.use((req, res, next) => { res.set('X-Skipped', 'no'); next(); }); // must be skipped on errors
    app.use(errorHandler);
    client = await start(app);
  });
  after(() => client.close());

  it('next(err) jumps to the error handler', async () => {
    const r = await client.request('/next-error');
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { handled: 'bad input' });
  });
  it('a thrown error reaches the error handler', async () => {
    assert.deepEqual((await client.request('/throw')).json, { handled: 'sync boom' });
  });
  it('a rejected promise from an async handler reaches the error handler', async () => {
    const r = await client.request('/async');
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { handled: 'async boom' });
  });
  it('normal middleware is skipped while there is an error', async () => {
    assert.equal((await client.request('/throw')).headers.get('x-skipped'), null);
  });
  it('error handlers are skipped when there is no error', async (t) => {
    const app = miniExpress();
    app.use((err, req, res, next) => res.send('should not run'));
    app.get('/', (req, res) => res.send('ok'));
    const c = await start(app);
    t.after(() => c.close());
    assert.equal((await c.request('/')).text, 'ok');
  });
  it('without an error handler, the default answer is a JSON 500 that hides details', async (t) => {
    const app = miniExpress();
    app.get('/', () => { throw new Error('secret database password'); });
    const c = await start(app);
    t.after(() => c.close());
    const original = console.error; console.error = () => {};
    const r = await c.request('/');
    console.error = original;
    assert.equal(r.status, 500);
    assert.deepEqual(r.json, { error: 'Internal Server Error' });
  });
});

describe('Level 5: miniExpress.json() body parser', () => {
  let client;
  before(async () => {
    const app = miniExpress();
    app.use(miniExpress.json({ limit: 1024 }));
    app.post('/echo', (req, res) => res.json({ body: req.body ?? 'undefined' }));
    app.use((err, req, res, next) => res.status(err.status ?? 500).json({ error: err.message }));
    client = await start(app);
  });
  after(() => client.close());

  it('parses a JSON body into req.body', async () => {
    assert.deepEqual((await client.request('/echo', jsonBody({ text: 'Buy milk' }))).json, { body: { text: 'Buy milk' } });
  });
  it('skips requests that are not JSON (req.body stays undefined)', async () => {
    const r = await client.request('/echo', { method: 'POST', body: 'hello', headers: { 'Content-Type': 'text/plain' } });
    assert.deepEqual(r.json, { body: 'undefined' });
  });
  it('invalid JSON becomes an error with status 400', async () => {
    const r = await client.request('/echo', jsonBody('{bad'));
    assert.equal(r.status, 400);
    assert.deepEqual(r.json, { error: 'Invalid JSON' });
  });
  it('a body over the limit becomes an error with status 413', async () => {
    const r = await client.request('/echo', jsonBody({ text: 'x'.repeat(2000) }));
    assert.equal(r.status, 413);
    assert.deepEqual(r.json, { error: 'Body too large' });
  });
});
