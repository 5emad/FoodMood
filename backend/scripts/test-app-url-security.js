const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildAbsoluteUrl, refreshPublicUrlCache } = require('../src/helpers/AppUrlHelper');

const request = (host) => ({ protocol: 'https', get: (name) => name === 'host' ? host : undefined });

test('absolute links use only configured or explicitly allowed origins', async (t) => {
  const previous = {
    APP_URL: process.env.APP_URL,
    ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
    FORCE_APP_URL: process.env.FORCE_APP_URL,
    NODE_ENV: process.env.NODE_ENV,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    refreshPublicUrlCache(process.env.APP_URL || '');
  });

  process.env.NODE_ENV = 'production';
  process.env.APP_URL = 'https://food.example.com';
  process.env.ALLOWED_ORIGINS = 'https://food.example.com,https://food.example.org';
  process.env.FORCE_APP_URL = 'false';
  refreshPublicUrlCache(process.env.APP_URL);

  assert.equal(await buildAbsoluteUrl(request('food.example.org'), '/guest/token'), 'https://food.example.org/guest/token');
  assert.equal(await buildAbsoluteUrl(request('attacker.example'), '/guest/token'), 'https://food.example.com/guest/token');
  assert.equal(await buildAbsoluteUrl(request('attacker.example'), '/payment/callback'), 'https://food.example.com/payment/callback');

  process.env.FORCE_APP_URL = 'true';
  assert.equal(await buildAbsoluteUrl(request('food.example.org'), '/guest'), 'https://food.example.com/guest');

  process.env.APP_URL = '';
  process.env.ALLOWED_ORIGINS = '';
  refreshPublicUrlCache('');
  await assert.rejects(buildAbsoluteUrl(request('attacker.example'), '/guest'), /APP_URL is required/);
});
