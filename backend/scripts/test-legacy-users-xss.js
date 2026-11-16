const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ejs = require('ejs');

test('legacy login metadata escapes attacker-controlled URL attributes', () => {
  const template = fs.readFileSync(path.join(__dirname, '..', 'views', 'partials', 'app-base-meta.ejs'), 'utf8');
  const payload = 'https://example.test/" onmouseover="alert(1)';
  const html = ejs.render(template, { clientBaseUrl: payload });
  assert.doesNotMatch(html, /content="https:\/\/example\.test\/" onmouseover=/);
  assert.match(html, /&#34; onmouseover=&#34;/);
});

test('legacy user table treats LDAP identifiers as data and dispatches actions safely', async () => {
  const file = path.join(__dirname, '..', 'public', 'js', 'admin-dashboard.js');
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf('async function loadUsers(');
  const end = source.indexOf('\nfunction goToUsersPage(', start);
  assert.ok(start >= 0 && end > start);

  const dangerousId = "ldap:alice');alert(1)//";
  let html = '';
  let onClick;
  const actions = [];
  const wrapper = {
    set innerHTML(value) { html = value; },
    addEventListener(name, callback) { if (name === 'click') onClick = callback; },
  };
  const context = vm.createContext({
    URLSearchParams,
    document: { getElementById: () => wrapper },
    api: async (url) => url.includes('/users?')
      ? { success: true, data: [{ _id: dangerousId, fullName: 'Alice', username: 'alice', role: 'user', status: 'active' }] }
      : { success: true, data: [] },
    usersMap: new Map(),
    userPagination: { page: 1, limit: 20 },
    departments: [],
    currentUserId: 'another-user',
    esc: (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'),
    tableActionsHtml: (value) => value,
    renderPaginationBar: () => '',
    openEditUser: (id) => actions.push(['edit', id]),
    deleteUser: (id) => actions.push(['delete', id]),
  });
  vm.runInContext(source.slice(start, end), context);
  await vm.runInContext('loadUsers()', context);

  assert.match(html, /data-user-action="edit"/);
  assert.match(html, /data-user-id="ldap:alice&#039;\);alert\(1\)\/\/"/);
  assert.doesNotMatch(html, /onclick="(?:openEditUser|deleteUser)/);
  assert.equal(typeof onClick, 'function');

  onClick({ target: { closest: () => ({ dataset: { userAction: 'edit', userId: dangerousId } }) } });
  onClick({ target: { closest: () => ({ dataset: { userAction: 'delete', userId: dangerousId } }) } });
  onClick({ target: { closest: () => ({ dataset: { userAction: 'edit', userId: 'unknown' } }) } });
  assert.deepEqual(actions, [['edit', dangerousId], ['delete', dangerousId]]);
});
