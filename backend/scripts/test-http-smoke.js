const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test('HTTP boots on loopback, serves login with CSP, and protects admin API without DB', async (t) => {
  const port = await availablePort();
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'foodmood-smoke-'));
  const child = spawn(process.execPath, ['backend/server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(port),
      BIND_HOST: '127.0.0.1',
      APP_URL: `http://127.0.0.1:${port}`,
      TRUST_TLS: 'false',
      MONGODB_URI: 'mongodb://127.0.0.1:65534/food_ordering',
      MONGODB_SERVER_SELECTION_TIMEOUT_MS: '600',
      MONGODB_CONNECT_TIMEOUT_MS: '600',
      CLUSTER_WORKERS: '1',
      LOG_DIR: logDir,
    },
    stdio: 'ignore',
  });
  t.after(() => {
    child.kill();
    fs.rmSync(logDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let health;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Server exited early: ${child.exitCode}`);
    try {
      health = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(500) });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  assert.equal(health?.status, 200, 'server did not start');
  const login = await fetch(`${base}/login`, { headers: { accept: 'text/html' } });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('content-security-policy') || '', /script-src 'self'; script-src-attr 'none'/);
  const admin = await fetch(`${base}/api/admin/dashboard`, { headers: { accept: 'application/json' } });
  assert.notEqual(admin.status, 200);
});
