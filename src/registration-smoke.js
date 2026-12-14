import 'dotenv/config';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomBytes } from 'node:crypto';
const base = process.env.API_URL || 'http://localhost:4000/api';
const suffix = randomBytes(10).toString('hex');
const emails = [`registration-${suffix}@example.com`, `isolation-${suffix}@example.com`];
const password = randomBytes(24).toString('base64url');
async function call(path, method = 'GET', body, token) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}
try {
  assert.equal((await call('/auth/register', 'POST', { email: 'bad', password: 'short' })).status, 400);
  const racing = await Promise.all([call('/auth/register', 'POST', { email: emails[0], password }), call('/auth/register', 'POST', { email: emails[0].toUpperCase(), password })]);
  assert.deepEqual(racing.map(r => r.status).sort(), [201, 409]);
  const first = racing.find(r => r.status === 201).data;
  assert.ok(first.accessToken && first.refreshToken); assert.equal(first.user.email, emails[0]);
  assert.equal(first.user.passwordHash, undefined);
  const second = await call('/auth/register', 'POST', { email: emails[1], password });
  assert.equal(second.status, 201);
  const tokenA = first.accessToken, tokenB = second.data.accessToken;
  assert.deepEqual((await call('/items', 'GET', undefined, tokenA)).data, []);
  assert.deepEqual((await call('/categories', 'GET', undefined, tokenB)).data, []);
  const name = 'Shared category name';
  const categoryA = await call('/categories', 'POST', { name }, tokenA);
  assert.equal(categoryA.status, 201);
  assert.equal((await call('/categories', 'POST', { name }, tokenB)).status, 201);
  const item = await call('/items', 'POST', { name: 'Private plates', quantity: 4, category: name }, tokenA);
  assert.equal(item.status, 201);
  assert.deepEqual((await call('/items', 'GET', undefined, tokenB)).data, []);
  assert.equal((await call(`/items/${item.data._id}`, 'PUT', { name: 'Unauthorized change', quantity: 0, category: name }, tokenB)).status, 404);
  assert.equal((await call(`/items/${item.data._id}`, 'DELETE', undefined, tokenB)).status, 404);
  assert.equal((await call(`/categories/${categoryA.data._id}`, 'DELETE', undefined, tokenB)).status, 404);
  assert.equal((await call('/categories', 'POST', { name: 'Only A' }, tokenA)).status, 201);
  assert.equal((await call('/items', 'POST', { name: 'Invalid category', quantity: 1, category: 'Only A' }, tokenB)).status, 400);
  const signedIn = await call('/auth/login', 'POST', { email: emails[0], password });
  assert.equal(signedIn.status, 200);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: signedIn.data.refreshToken })).status, 200);
  assert.equal((await call('/items', 'GET', undefined, tokenA)).data[0].name, 'Private plates');
  console.log('Passed: registration, immediate login, duplicate email race, password validation, refresh and cross-account inventory isolation.');
} finally {
  const db = await mongoose.createConnection(process.env.MONGODB_URI, { dbName: 'inventory_db' }).asPromise();
  try {
    const users = await db.collection('users').find({ email: { $in: emails } }).toArray();
    const ids = users.map(user => user._id);
    await db.collection('products').deleteMany({ owner: { $in: ids } });
    await db.collection('categories').deleteMany({ owner: { $in: ids } });
    await db.collection('refreshsessions').deleteMany({ user: { $in: ids } });
    await db.collection('users').deleteMany({ email: { $in: emails } });
  } finally { await db.close(); }
}
