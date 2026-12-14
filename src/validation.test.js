import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemSchema, categorySchema } from './validation.js';
const item = { name: ' Dinner plates ', quantity: 6, category: ' Kitchen ' };
test('items need only name, quantity and category', () => {
  assert.deepEqual(itemSchema.parse(item), { name: 'Dinner plates', quantity: 6, category: 'Kitchen' });
  assert.equal(itemSchema.safeParse({ ...item, sku: 'OLD' }).success, false);
});
test('rejects invalid quantities and empty names or categories', () => {
  for (const patch of [{ quantity: -1 }, { quantity: 1.5 }, { quantity: Infinity }, { name: ' ' }, { category: '' }]) {
    assert.equal(itemSchema.safeParse({ ...item, ...patch }).success, false);
  }
  assert.equal(itemSchema.safeParse({ ...item, quantity: 0 }).success, true);
});
test('category names are trimmed and bounded', () => {
  assert.equal(categorySchema.parse({ name: ' Kitchen ' }).name, 'Kitchen');
  for (const name of ['', ' ', 'a'.repeat(61)]) assert.equal(categorySchema.safeParse({ name }).success, false);
});
