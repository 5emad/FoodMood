const test = require('node:test');
const assert = require('node:assert/strict');
const Week = require('../src/models/Week');
const { getReportsAccessForUser, assertReportsAccess } = require('../src/helpers/ReportsAccessHelper');

test('inactive weeks are accessible and active weeks are rejected by the report API guard', async () => {
  const originalFindById = Week.findById;
  try {
    Week.findById = async (id) => ({ _id: id, isActive: id === 'active', status: id === 'active' ? 'active' : 'inactive' });
    assert.equal((await getReportsAccessForUser(null, { weekId: 'inactive' })).allowed, true);
    assert.equal((await getReportsAccessForUser(null, { weekId: 'active' })).allowed, false);
    await assertReportsAccess(null, { weekId: 'inactive' });
    await assert.rejects(assertReportsAccess(null, { weekId: 'active' }), { status: 403 });
  } finally {
    Week.findById = originalFindById;
  }
});

test('monthly access remains available when active weeks exist', async () => {
  const status = await getReportsAccessForUser(null, { range: { start: new Date(), end: new Date() } });
  assert.equal(status.allowed, true);
});
