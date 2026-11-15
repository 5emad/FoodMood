const assert = require('node:assert/strict');
const { test } = require('node:test');
const express = require('express');
const mongoSanitize = require('../src/middleware/mongoSanitize');
const { isTrustedProxySocket } = require('../src/helpers/ClientIpHelper');
const { safeJsonForHtml } = require('../src/helpers/ClientErrorHelper');

function check(body, query = {}, params = {}) {
  const req = { body, query, params };
  let nextCalled = false;
  const res = {
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
  };
  mongoSanitize(req, res, () => { nextCalled = true; });
  return { req, res, nextCalled };
}

test('rejects nested Mongo operators in JSON, query, and path input', () => {
  for (const input of [
    check({ username: { $ne: null } }),
    check({ password: [{ value: { $gt: '' } }] }),
    check({}, { 'user.role': 'admin' }),
    check({}, {}, { id: { $where: 'true' } }),
    check(JSON.parse('{"__proto__":{"polluted":true}}')),
  ]) {
    assert.equal(input.nextCalled, false);
    assert.equal(input.res.statusCode, 400);
    assert.equal(input.res.body.success, false);
  }
  assert.equal({}.polluted, undefined);
});

test('allows ordinary strings including password symbols without changing them', () => {
  const body = { password: '<img src=x onerror=alert(1)>', profile: { name: '$valid.text' } };
  const result = check(body);
  assert.equal(result.nextCalled, true);
  assert.equal(result.req.body, body);
});

test('embedded bootstrap JSON cannot close its script tag', () => {
  const encoded = safeJsonForHtml({ name: '</script><img src=x onerror=alert(1)>' });
  assert.equal(encoded.includes('</script>'), false);
  assert.equal(JSON.parse(encoded).name, '</script><img src=x onerror=alert(1)>');
});

test('Express rejects encoded NoSQL query operators before a route runs', async () => {
  const app = express();
  app.use(express.json());
  app.use(mongoSanitize);
  app.get('/search', (_req, res) => res.json({ success: true }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const port = server.address().port;
    const response = await fetch(`http://127.0.0.1:${port}/search?userId%5B%24ne%5D=null`);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).success, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('only configured proxy sockets may supply forwarded client details', async () => {
  assert.equal(isTrustedProxySocket('203.0.113.50'), false);
  assert.equal(isTrustedProxySocket('127.0.0.1'), true);
  const app = express();
  app.set('trust proxy', isTrustedProxySocket);
  app.get('/ip', (req, res) => res.json({ ip: req.ip, protocol: req.protocol }));
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/ip`, {
      headers: { 'X-Forwarded-For': '198.51.100.9', 'X-Forwarded-Proto': 'https' },
    });
    assert.deepEqual(await response.json(), { ip: '198.51.100.9', protocol: 'https' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
