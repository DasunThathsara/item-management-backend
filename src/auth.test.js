import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { hashPassword, verifyPassword, signToken, verifyToken, loginSchema, registerSchema } from './auth.js';
process.env.JWT_SECRET = 'unit-test-secret-used-only-in-tests-123456789';
test('registration validates email, password length and rejects extra fields', () => {
  assert.equal(registerSchema.parse({ email: ' TEST@HOME.LOCAL ', password: 'long-enough-password' }).email, 'test@home.local');
  for (const body of [{ email: 'invalid', password: 'long-enough-password' }, { email: 'test@home.local', password: 'short' }, { email: 'test@home.local', password: 'long-enough-password', role: 'admin' }]) {
    assert.equal(registerSchema.safeParse(body).success, false);
  }
});
test('passwords are salted hashes and incorrect passwords fail', async () => {
  const hash = await hashPassword('correct-password');
  assert.notEqual(hash, await hashPassword('correct-password'));
  assert.equal(await verifyPassword('correct-password', hash), true);
  assert.equal(await verifyPassword('wrong-password', hash), false);
});
test('JWT validates signature, expiry, algorithm, issuer and audience', () => {
  const token = signToken({ _id: '507f1f77bcf86cd799439011', tokenVersion: 3 }, '507f1f77bcf86cd799439012');
  assert.equal(verifyToken(token).version, 3);
  assert.equal(verifyToken(token).sub, '507f1f77bcf86cd799439011');
  assert.equal(verifyToken(token).sid, '507f1f77bcf86cd799439012');
  assert.equal(verifyToken(token).exp - verifyToken(token).iat, 900);
  const valid = { algorithm: 'HS256', issuer: 'home-inventory', audience: 'home-inventory-web', expiresIn: '1h' };
  for (const [secret, options] of [
    ['different-secret', valid],
    [process.env.JWT_SECRET, { ...valid, expiresIn: -1 }],
    [process.env.JWT_SECRET, { ...valid, audience: 'wrong-app' }],
    [process.env.JWT_SECRET, { ...valid, issuer: 'wrong-issuer' }],
    [process.env.JWT_SECRET, { ...valid, algorithm: 'HS384' }]
  ]) assert.throws(() => verifyToken(jwt.sign({ sub: 'test' }, secret, options)));
});
test('login validates and normalizes email without trimming passwords', () => {
  assert.deepEqual(loginSchema.parse({ email: ' ADMIN@HOME.LOCAL ', password: ' password ' }), { email: 'admin@home.local', password: ' password ' });
  assert.equal(loginSchema.safeParse({ email: 'invalid', password: '' }).success, false);
});
