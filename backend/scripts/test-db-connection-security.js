const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const connectDB = require('../src/config/database');

test('plaintext MongoDB URIs are limited to one loopback host', () => {
  const allowed = [
    'mongodb://user:secret@127.0.0.1:27017/food_ordering',
    'mongodb://user:secret@localhost:27017/food_ordering',
    'mongodb://user:secret@[::1]:27017/food_ordering',
  ];
  const denied = [
    'mongodb://user:secret@127.0.0.1:27017,attacker.example:27017/food_ordering',
    'mongodb://user:secret@localhost.evil.example:27017/food_ordering',
    'mongodb://user:secret@0.0.0.0:27017/food_ordering',
    'mongodb+srv://user:secret@attacker.example/food_ordering',
  ];
  allowed.forEach((uri) => assert.equal(connectDB.isLoopbackMongoUri(uri), true, uri));
  denied.forEach((uri) => assert.equal(connectDB.isLoopbackMongoUri(uri), false, uri));
});

test('Docker plaintext exception only accepts the internal Mongo hostname', (t) => {
  const old = process.env.MONGODB_DOCKER_INTERNAL;
  t.after(() => {
    if (old === undefined) delete process.env.MONGODB_DOCKER_INTERNAL;
    else process.env.MONGODB_DOCKER_INTERNAL = old;
  });
  const uri = 'mongodb://user:secret@mongo:27017/food_ordering';
  delete process.env.MONGODB_DOCKER_INTERNAL;
  assert.equal(connectDB.isDockerMongoUri(uri), false);
  process.env.MONGODB_DOCKER_INTERNAL = 'true';
  assert.equal(connectDB.isDockerMongoUri(uri), true);
  assert.equal(connectDB.isDockerMongoUri('mongodb://user:secret@mongo.evil.example:27017/food_ordering'), false);
  assert.equal(connectDB.isDockerMongoUri('mongodb://user:secret@mongo:27018/food_ordering'), false);
  assert.equal(connectDB.isDockerMongoUri('mongodb://user:secret@mongo:27017,evil.example:27017/food_ordering'), false);
});

test('production rejects multi-host MongoDB without TLS before connecting', async (t) => {
  const oldEnv = {
    NODE_ENV: process.env.NODE_ENV,
    MONGODB_URI: process.env.MONGODB_URI,
    MONGODB_TLS: process.env.MONGODB_TLS,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.NODE_ENV = 'production';
  process.env.MONGODB_URI = 'mongodb://user:secret@127.0.0.1:27017,attacker.example:27017/food_ordering';
  process.env.MONGODB_TLS = 'false';
  let called = false;
  t.mock.method(mongoose, 'connect', async () => { called = true; });
  await assert.rejects(connectDB(), /TLS is required/);
  assert.equal(called, false);
});
