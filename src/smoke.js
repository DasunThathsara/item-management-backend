import assert from 'node:assert/strict';
import 'dotenv/config';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
const base = process.env.API_URL || 'http://localhost:4000/api';
let token;
async function call(path, method = 'GET', body) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}
let categoryId;
const itemIds = [];
try {
  assert.equal((await call('/health')).data.status, 'ok');
  for (const [path, method] of [['/items', 'GET'], ['/items', 'POST'], ['/items/507f1f77bcf86cd799439011', 'PUT'], ['/items/507f1f77bcf86cd799439011', 'DELETE'], ['/categories', 'GET'], ['/categories', 'POST'], ['/categories/507f1f77bcf86cd799439011', 'DELETE'], ['/auth/me', 'GET']]) {
    assert.equal((await call(path, method)).status, 401);
  }
  token = 'invalid-token';
  assert.equal((await call('/items')).status, 401);
  token = undefined;
  assert.equal((await call('/auth/login', 'POST', { email: process.env.ADMIN_EMAIL, password: 'incorrect-test-password' })).status, 401);
  const login = await call('/auth/login', 'POST', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  assert.equal(login.status, 200); token = login.data.accessToken;
  let refreshToken = login.data.refreshToken;
  assert.equal(login.data.expiresIn, 900);
  const claims = jwt.decode(token);
  token = jwt.sign({ sid: claims.sid, version: claims.version }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: claims.sub, issuer: claims.iss, audience: claims.aud, expiresIn: -1
  });
  const expired = await call('/items');
  assert.equal(expired.status, 401); assert.equal(expired.data.code, 'ACCESS_TOKEN_EXPIRED');
  const refreshed = await call('/auth/refresh', 'POST', { refreshToken });
  assert.equal(refreshed.status, 200);
  assert.notEqual(refreshed.data.refreshToken, refreshToken);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken })).status, 401);
  token = refreshed.data.accessToken; refreshToken = refreshed.data.refreshToken;
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: 'invalid' })).status, 401);
  assert.equal((await call('/auth/me')).data.user.email, process.env.ADMIN_EMAIL.toLowerCase());
  const name = `Test category ${Date.now()}`;
  const createdCategory = await call('/categories', 'POST', { name });
  assert.equal(createdCategory.status, 201); categoryId = createdCategory.data._id;
  assert.equal((await call('/categories', 'POST', { name: name.toUpperCase() })).status, 409);
  assert.ok((await call('/categories')).data.some(c => c._id === categoryId));
  assert.equal((await call('/items', 'POST', { name: 'Invalid', quantity: 1, category: 'missing-' + name })).status, 400);
  for (let i = 0; i < 2; i++) {
    const created = await call('/items', 'POST', { name: `Temporary item ${i}`, quantity: 3, category: name });
    assert.equal(created.status, 201); itemIds.push(created.data._id);
    assert.deepEqual(Object.keys(created.data).sort(), ['_id', 'category', 'name', 'quantity']);
  }
  assert.equal((await call(`/categories/${categoryId}`, 'DELETE')).status, 409);
  const updated = await call(`/items/${itemIds[0]}`, 'PUT', { name: 'Updated item', quantity: 0, category: name });
  assert.equal(updated.status, 200); assert.equal(updated.data.quantity, 0);
  assert.ok((await call('/items')).data.some(item => item._id === itemIds[0] && item.name === 'Updated item'));
  for (const id of itemIds) assert.equal((await call(`/items/${id}`, 'DELETE')).status, 204);
  itemIds.length = 0;
  assert.equal((await call(`/categories/${categoryId}`, 'DELETE')).status, 204); categoryId = null;
  // A second session verifies absolute refresh expiry without expiring the
  // main session needed to test logout below.
  const second = await call('/auth/login', 'POST', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  assert.equal(second.status, 200);
  const db = await mongoose.createConnection(process.env.MONGODB_URI, { dbName: 'inventory_db' }).asPromise();
  try {
    await db.collection('refreshsessions').updateOne({ _id: new mongoose.Types.ObjectId(jwt.decode(second.data.accessToken).sid) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  } finally { await db.close(); }
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: second.data.refreshToken })).status, 401);
  assert.equal((await call('/auth/logout', 'POST')).status, 204);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken })).status, 401);
  assert.equal((await call('/items')).status, 401); token = undefined;
  console.log('Passed: access expiry, refresh rotation, replay rejection, refresh expiry, logout revocation, protected APIs, item CRUD and categories.');
} finally {
  for (const id of itemIds) await call(`/items/${id}`, 'DELETE');
  if (categoryId) await call(`/categories/${categoryId}`, 'DELETE');
}
