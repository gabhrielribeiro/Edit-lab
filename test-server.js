const test = require('node:test');
const assert = require('node:assert/strict');
const { app } = require('./server');

const request = require('supertest');

test('GET / returns the home page', async () => {
  const response = await request(app).get('/');
  assert.equal(response.status, 200);
  assert.match(response.text, /Editor Colaborativo/i);
});

test('GET /health returns ok', async () => {
  const response = await request(app).get('/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
});
