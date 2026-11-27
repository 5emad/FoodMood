// node --test backend/scripts/test-survey-access.js
// Unit tests (no database): survey anonymity guarantees and admin section guard.
const test = require('node:test');
const assert = require('node:assert/strict');

const SurveyResponse = require('../src/models/SurveyResponse');
const SurveyReceipt = require('../src/models/SurveyReceipt');
const { cycleKeyFor } = require('../src/services/SurveyService');
const { normalizePermissions, adminSectionGuard, ADMIN_SECTIONS } = require('../src/helpers/AdminAccessHelper');

test('survey responses carry no identity or precise time', () => {
  const paths = Object.keys(SurveyResponse.schema.paths);
  for (const forbidden of ['userId', 'username', 'ldapUsername', 'guestId', 'department', 'ip', 'createdAt', 'updatedAt', 'voterHash']) {
    assert.ok(!paths.includes(forbidden), `SurveyResponse must not store ${forbidden}`);
  }
  const doc = new SurveyResponse({ surveyId: '6a53d70de1e354c539b3ab1b', cycleKey: '1405-W01', day: new Date() });
  assert.match(doc._id, /^[0-9a-f-]{36}$/, 'random UUID id, not a time-ordered ObjectId');
});

test('receipts never link to answers', () => {
  const paths = Object.keys(SurveyReceipt.schema.paths);
  assert.ok(!paths.includes('responseId'));
  assert.ok(!paths.includes('answers'));
  assert.ok(paths.includes('voterHash'));
});

test('cycle keys', () => {
  const d = new Date('2026-11-27T08:00:00Z');
  assert.match(cycleKeyFor('weekly', d), /^\d{4}-W\d{2}$/);
  assert.match(cycleKeyFor('monthly', d), /^\d{4}-M\d{2}$/);
  assert.equal(cycleKeyFor('once', d), 'once');
});

test('permission normalisation keeps known sections only', () => {
  assert.equal(normalizePermissions(undefined), null);
  assert.equal(normalizePermissions([]), null);
  assert.deepEqual(normalizePermissions(['orders', 'orders', 'bogus', 'surveys']), ['orders', 'surveys']);
  assert.ok(ADMIN_SECTIONS.includes('dashboard'));
});

function run(path, user, perms) {
  return new Promise((resolve) => {
    const req = { path, method: 'GET', user, _adminPermissions: perms };
    const res = { status(code) { this.code = code; return this; }, json() { resolve(this.code); } };
    adminSectionGuard(req, res, () => resolve(200));
  });
}

test('section guard blocks restricted admins and leaves others alone', async () => {
  const admin = { role: 'admin', id: 'x' };
  assert.equal(await run('/payments', admin, ['orders']), 403);
  assert.equal(await run('/payment-settings', admin, ['orders']), 403);
  assert.equal(await run('/surveys/1/results', admin, ['surveys']), 200);
  assert.equal(await run('/users', admin, null), 200, 'no list = full access');
  assert.equal(await run('/settings', admin, ['orders']), 200, 'unmapped paths keep their own role checks');
  assert.equal(await run('/payments', { role: 'superadmin' }, ['orders']), 200, 'superadmin is never restricted');
  assert.equal(await run('/weeks', admin, ['orders']), 200, 'shared week list stays readable');
  const post = await new Promise((resolve) => {
    const req = { path: '/weeks', method: 'POST', user: admin, _adminPermissions: ['orders'] };
    const res = { status(code) { this.code = code; return this; }, json() { resolve(this.code); } };
    adminSectionGuard(req, res, () => resolve(200));
  });
  assert.equal(post, 403, 'but editing weeks still needs the weeks section');
});
