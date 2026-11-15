const assert = require('node:assert/strict');
const { test } = require('node:test');
const Week = require('../src/models/Week');
const DailyMenu = require('../src/models/DailyMenu');
const Order = require('../src/models/Order');
const AppSetting = require('../src/models/AppSetting');
const { getReportsAccessForUser, assertReportsAccess } = require('../src/helpers/ReportsAccessHelper');

function query(value) {
  return {
    select() { return this; },
    lean: async () => value,
  };
}

function mockData(t, { active = true, pending = 2, payment = null } = {}) {
  const week = {
    _id: 'week-active', isActive: active,
    startDate: new Date('2026-11-08T00:00:00Z'),
    endDate: new Date('2026-11-14T00:00:00Z'),
  };
  t.mock.method(Week, 'findById', async () => week);
  t.mock.method(Week, 'findOne', () => query(active ? week : null));
  t.mock.method(Week, 'find', () => query(active ? [week] : []));
  t.mock.method(DailyMenu, 'find', () => query([{ _id: 'menu-active' }]));
  t.mock.method(AppSetting, 'findOne', () => query({ payment }));
  const count = t.mock.method(Order, 'countDocuments', async (filter) => {
    assert.equal(filter.status, 'pending');
    assert.deepEqual(filter.$or[0].weekId.$in, ['week-active']);
    assert.deepEqual(filter.$or[1].dailyMenuId.$in, ['menu-active']);
    assert.equal(filter.$or[2].weekId, null);
    assert.equal(filter.$or[2].dailyMenuId, null);
    return pending;
  });
  return count;
}

test('active week reports require approval for pending orders in that week', async (t) => {
  const count = mockData(t);
  const status = await getReportsAccessForUser({ role: 'admin' }, { weekId: 'week-active' });
  assert.equal(status.allowed, false);
  assert.equal(status.pendingCount, 2);
  assert.equal(count.mock.callCount(), 1);
  await assert.rejects(assertReportsAccess({ role: 'admin' }, { weekId: 'week-active' }), { status: 403 });
});

test('inactive week reports remain accessible even when another week has pending orders', async (t) => {
  const count = mockData(t, { active: false });
  const status = await getReportsAccessForUser({ role: 'admin' }, { weekId: 'week-inactive' });
  assert.equal(status.allowed, true);
  assert.equal(status.pendingCount, 0);
  assert.equal(count.mock.callCount(), 0);
});

test('range reports gate only when they overlap an active week with pending orders', async (t) => {
  mockData(t);
  const status = await getReportsAccessForUser({ role: 'admin' }, {
    range: { start: new Date('2026-11-01'), end: new Date('2026-11-30') },
  });
  assert.equal(status.allowed, false);
});

test('range reports without active weeks remain accessible', async (t) => {
  const count = mockData(t, { active: false });
  const status = await getReportsAccessForUser({ role: 'admin' }, {
    range: { start: new Date('2026-10-01'), end: new Date('2026-10-31') },
  });
  assert.equal(status.allowed, true);
  assert.equal(count.mock.callCount(), 0);
});

test('auto-confirm payment mode preserves report access', async (t) => {
  mockData(t, { payment: { enabled: true, scopes: { cart: true } } });
  const status = await getReportsAccessForUser({ role: 'admin' }, { weekId: 'week-active' });
  assert.equal(status.allowed, true);
});
