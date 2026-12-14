import assert from 'node:assert/strict';
const base = process.env.API_URL || 'http://localhost:4000/api';
async function call(path, method = 'GET', body) {
  const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: response.status, data: response.status === 204 ? null : await response.json() };
}
let categoryId;
const itemIds = [];
try {
  assert.equal((await call('/health')).data.status, 'ok');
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
  console.log('Passed: item CRUD, quantity editing, categories, duplicate protection, category selection and in-use deletion protection.');
} finally {
  for (const id of itemIds) await call(`/items/${id}`, 'DELETE');
  if (categoryId) await call(`/categories/${categoryId}`, 'DELETE');
}
