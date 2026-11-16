const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test, mock } = require('node:test');
const Guest = require('../src/models/Guest');
const SecurityLog = require('../src/models/SecurityLog');
const access = require('../src/services/GuestAccessService');

const id = '507f1f77bcf86cd799439011';
const guest = {
  _id: id,
  guestCode: '3456',
  fullName: 'Guest',
  status: 'active',
  guestType: 'permanent',
  linkVersion: 1,
  passwordHash: '',
  loginAttempts: 0,
  async save() { return this; },
};

mock.method(Guest, 'findById', () => ({ select: async () => guest }));
mock.method(Guest, 'findOne', () => ({ select: async () => guest }));
mock.method(Guest, 'findOneAndUpdate', async (filter, update) => {
  if (guest.magicTokenHash !== filter.magicTokenHash || guest.magicUsedAt || guest.magicExpiresAt <= filter.magicExpiresAt.$gt) return null;
  Object.assign(guest, update.$set);
  return guest;
});
mock.method(Guest, 'updateOne', async (_query, update) => {
  Object.assign(guest, update.$set || {});
  guest.linkVersion += update.$inc?.linkVersion || 0;
});
mock.method(SecurityLog, 'create', async () => ({}));

function request() {
  const req = { headers: { 'user-agent': 'guest-test' }, user: { username: 'admin' } };
  const regenerate = (callback) => {
    req.session = { regenerate };
    callback();
  };
  req.session = { regenerate };
  req.get = (name) => req.headers[name.toLowerCase()] || '';
  return req;
}

function captcha(req, answer) {
  const salt = crypto.randomBytes(16).toString('hex');
  req.session.guestCaptcha = {
    salt,
    hash: crypto.createHmac('sha256', salt).update(answer).digest('hex'),
    expiresAt: Date.now() + 60_000,
  };
}

test('password login accepts Persian guest code and captcha digits', async () => {
  await access.setGuestPassword(id, 'GuestPass7');
  const req = request();
  captcha(req, 'A3C7D');
  const loggedIn = await access.loginWithPassword(req, {
    code: '۳۴۵۶', password: 'GuestPass7', captcha: 'A۳C۷D',
  });
  assert.equal(loggedIn.guestCode, '3456');
  assert.equal(req.session.guestAuth.guestId, id);
  assert.equal(req.session.guestAuth.v, guest.linkVersion);
});

test('magic link is a same-origin path and only its hash is stored', async () => {
  const req = request();
  const before = Date.now();
  const result = await access.createMagicLink(req, id, 30);
  assert.match(result.linkPath, /^\/guest\/[A-Za-z0-9_-]{43}$/);
  assert.equal(result.loginUrl, '/guest');
  assert.equal(result.magic.active, true);
  assert.ok(new Date(result.magic.expiresAt).getTime() >= before + 30 * 60_000);
  assert.ok(new Date(result.magic.expiresAt).getTime() <= Date.now() + 30 * 60_000);
  const token = result.linkPath.split('/').at(-1);
  assert.equal(guest.magicTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.equal(JSON.stringify(result).includes(guest.magicTokenHash), false);
  const loginReq = request();
  const loggedIn = await access.loginWithMagicLink(loginReq, token);
  assert.equal(loggedIn.guestCode, guest.guestCode);
  assert.equal(loginReq.session.guestAuth.guestId, id);
  await assert.rejects(access.loginWithMagicLink(request(), token), { status: 410 });
});

test('guest password API rejects non-string input instead of coercing query objects', async () => {
  await assert.rejects(
    access.setGuestPassword(id, { $ne: null }),
    (error) => error.status === 400,
  );
});
