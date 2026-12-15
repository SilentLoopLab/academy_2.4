import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, resolve, extname, sep } from 'node:path';

export default function miniExpress() {
  const router = createRouter();

  function app(req, res) {
    addHelpers(req, res);
    router(req, res, (err) => finish(err, req, res));
  }

  for (const name of ['use', 'get', 'post', 'put', 'patch', 'delete']) {
    app[name] = (...args) => {
      router[name](...args);
      return app;
    };
  }

  app.listen = (...args) => http.createServer(app).listen(...args);

  return app;
}

miniExpress.Router = () => createRouter();

function createRouter() {
  const stack = [];

  function router(req, res, done) {
    const path = req.path;
    let index = 0;

    function next(err) {
      req.path = path;

      while (index < stack.length) {
        const layer = stack[index++];

        const params = matchLayer(layer, req);
        if (params === null) continue;

        const isErrorHandler = layer.handler.length === 4;
        if (err && !isErrorHandler) continue;
        if (!err && isErrorHandler) continue;

        req.params = params;
        if (layer.isPrefix) req.path = removePrefix(path, layer.path);
        try {
          const result = err
            ? layer.handler(err, req, res, next)
            : layer.handler(req, res, next);
          if (result && typeof result.then === 'function') {
            result.catch(next);
          }
        } catch (thrown) {
          next(thrown);
        }
        return;
      }
      done(err);
    }

    next();
  }

  router.use = (pathOrHandler, ...handlers) => {
    let path = '/';
    if (typeof pathOrHandler === 'string') {
      path = pathOrHandler;
    } else {
      handlers.unshift(pathOrHandler);
    }
    for (const handler of handlers) {
      stack.push({ method: null, path, isPrefix: true, handler });
    }
    return router;
  };

  function addRoute(method, path, handlers) {
    for (const handler of handlers) {
      stack.push({ method, path, isPrefix: false, handler });
    }
    return router;
  }

  router.get = (path, ...handlers) => addRoute('GET', path, handlers);
  router.post = (path, ...handlers) => addRoute('POST', path, handlers);
  router.put = (path, ...handlers) => addRoute('PUT', path, handlers);
  router.patch = (path, ...handlers) => addRoute('PATCH', path, handlers);
  router.delete = (path, ...handlers) => addRoute('DELETE', path, handlers);

  return router;
}

function removePrefix(path, prefix) {
  if (prefix === '/') return path;
  return path.slice(prefix.length) || '/';
}

function addHelpers(req, res) {
  const questionMark = req.url.indexOf('?');
  req.path = questionMark === -1 ? req.url : req.url.slice(0, questionMark);
  req.query = parseQuery(questionMark === -1 ? '' : req.url.slice(questionMark + 1));
  req.params = {};

  res.status = (code) => {
    res.statusCode = code;
    return res;
  };

  res.set = (name, value) => {
    res.setHeader(name, value);
    return res;
  };

  res.json = (data) => {
    const body = JSON.stringify(data);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(body)); // bytes, not characters!
    res.end(body);
    return res;
  };

  res.send = (data) => {
    if (typeof data === 'object' && data !== null) {
      return res.json(data);
    }
    const body = String(data ?? '');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Length', Buffer.byteLength(body));
    res.end(body);
    return res;
  };

  res.redirect = (url, status = 302) => {
    res.statusCode = status;
    res.setHeader('Location', url);
    res.end();
    return res;
  };
}

function parseQuery(queryString) {
  const query = {};
  for (const [key, value] of new URLSearchParams(queryString)) {
    if (!Object.hasOwn(query, key)) {
      query[key] = value;
    } else if (Array.isArray(query[key])) {
      query[key].push(value);
    } else {
      query[key] = [query[key], value];
    }
  }
  return query;
}

function matchLayer(layer, req) {
  if (layer.method !== null && layer.method !== req.method) return null;
  return layer.isPrefix ? matchPrefix(layer.path, req.path) : matchRoute(layer.path, req.path);
}

function matchPrefix(prefix, path) {
  if (prefix === '/' || path === prefix || path.startsWith(prefix + '/')) return {};
  return null;
}

function matchRoute(routePath, path) {
  const routeParts = routePath.split('/');
  const pathParts = path.split('/');
  if (routeParts.length !== pathParts.length) return null;

  const params = {};
  for (let i = 0; i < routeParts.length; i++) {
    if (routeParts[i].startsWith(':')) {
      params[routeParts[i].slice(1)] = safeDecode(pathParts[i]);
    } else if (routeParts[i] !== pathParts[i]) {
      return null;
    }
  }
  return params;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function finish(err, req, res) {
  if (res.headersSent) return;
  if (err) {
    console.error(err);
    res.status(500).json({ error: 'Internal Server Error' });
  } else {
    res.status(404).json({ error: `Cannot ${req.method} ${req.path}` });
  }
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

miniExpress.json = (options = {}) => {
  const limit = options.limit ?? 100 * 1024;

  return (req, res, next) => {
    const type = req.headers['content-type'] ?? '';
    if (!type.includes('application/json')) return next();

    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        next(httpError(413, 'Body too large'));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (failed) return;
      const text = Buffer.concat(chunks).toString('utf8');
      if (text !== '') {
        try {
          req.body = JSON.parse(text);
        } catch {
          next(httpError(400, 'Invalid JSON'));
          return;
        }
      }
      next();
    });

    req.on('error', (err) => {
      if (failed) return;
      failed = true;
      next(err);
    });
  };
};

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

miniExpress.static = (folder) => {
  const rootDir = resolve(folder);

  return async (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();

    let urlPath = safeDecode(req.path);
    if (urlPath.endsWith('/')) urlPath += 'index.html';

    const filePath = join(rootDir, urlPath);
    if (!filePath.startsWith(rootDir + sep)) return next();

    let data;
    try {
      data = await readFile(filePath);
    } catch {
      return next();
    }

    const type = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', data.length);
    res.end(req.method === 'HEAD' ? undefined : data);
  };
};
