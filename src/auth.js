import { randomBytes, createHash, scrypt as deriveKey, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';

const scrypt = promisify(deriveKey);
export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(256)
}).strict();
export const registerSchema = loginSchema.extend({ password: z.string().min(12).max(256) });
const User = mongoose.model('User', new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  tokenVersion: { type: Number, default: 0 }
}, { timestamps: true }));
const RefreshSession = mongoose.model('RefreshSession', new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true, unique: true },
  version: { type: Number, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }
}, { timestamps: true }));
const refreshSchema = z.object({ refreshToken: z.string().regex(/^[a-f0-9]{96}$/) }).strict();
const digest = token => createHash('sha256').update(token).digest('hex');
const newRefreshToken = () => randomBytes(48).toString('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}
export async function verifyPassword(password, stored) {
  const [salt, hex] = stored.split(':');
  const expected = Buffer.from(hex, 'hex');
  const actual = await scrypt(password, salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
const options = { algorithm: 'HS256', issuer: 'home-inventory', audience: 'home-inventory-web', expiresIn: '15m' };
export function signToken(user, sessionId) {
  return jwt.sign({ version: user.tokenVersion, sid: String(sessionId) }, process.env.JWT_SECRET, { ...options, subject: String(user._id), jwtid: randomBytes(16).toString('hex') });
}
export function verifyToken(token) {
  return jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], issuer: options.issuer, audience: options.audience });
}
const publicUser = user => ({ id: String(user._id), email: user.email });
let dummyHash;
export async function initializeAuth() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET.startsWith('replace-with-')) throw new Error('Set JWT_SECRET to at least 32 random characters.');
  await Promise.all([User.init(), RefreshSession.init()]);
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (email && password) {
    if (!z.string().email().safeParse(email).success || password.length < 12 || password.length > 256) throw new Error('Set a valid ADMIN_EMAIL and an ADMIN_PASSWORD of 12-256 characters.');
    const passwordHash = await hashPassword(password);
    await User.updateOne({ email }, { $setOnInsert: { email, passwordHash, tokenVersion: 0 } }, { upsert: true });
  }
  dummyHash = await hashPassword(randomBytes(32).toString('hex'));
  return (email && await User.findOne({ email })) || await User.findOne().sort({ createdAt: 1 });
}
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { message: 'Too many login attempts. Try again in 15 minutes.' }
});
export async function login(req, res) {
  const { email, password } = loginSchema.parse(req.body);
  const user = await User.findOne({ email }).select('+passwordHash');
  const valid = await verifyPassword(password, user?.passwordHash || dummyHash);
  if (!user || !valid) return res.status(401).json({ message: 'Invalid email or password.' });
  await issueSession(user, res);
}
async function issueSession(user, res, status = 200) {
  const refreshToken = newRefreshToken();
  const session = await RefreshSession.create({ user: user._id, tokenHash: digest(refreshToken), version: user.tokenVersion, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) });
  res.status(status).set('Cache-Control', 'no-store').json({ accessToken: signToken(user, session._id), refreshToken, expiresIn: 900, user: publicUser(user) });
}
export async function register(req, res) {
  const { email, password } = registerSchema.parse(req.body);
  const passwordHash = await hashPassword(password);
  let user;
  try { user = await User.create({ email, passwordHash }); }
  catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'An account with this email already exists.' });
    throw error;
  }
  await issueSession(user, res, 201);
}
export async function refresh(req, res) {
  res.set('Cache-Control', 'no-store');
  const parsed = refreshSchema.safeParse(req.body);
  if (!parsed.success) return res.status(401).json({ code: 'REFRESH_INVALID', message: 'Your session has ended. Please sign in again.' });
  const refreshToken = newRefreshToken();
  // Only one request can consume a refresh token. Rotation does not extend the
  // original 30-day session lifetime; expired records are also removed by TTL.
  const session = await RefreshSession.findOneAndUpdate(
    { tokenHash: digest(parsed.data.refreshToken), expiresAt: { $gt: new Date() } },
    { $set: { tokenHash: digest(refreshToken) } }, { new: true }
  );
  const user = session && await User.findById(session.user);
  if (!user || user.tokenVersion !== session.version) {
    if (session) await RefreshSession.deleteOne({ _id: session._id });
    return res.status(401).json({ code: 'REFRESH_INVALID', message: 'Your session has ended. Please sign in again.' });
  }
  res.json({ accessToken: signToken(user, session._id), refreshToken, expiresIn: 900, user: publicUser(user) });
}
export async function requireAuth(req, res, next) {
  const token = req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return res.status(401).json({ message: 'Please sign in to continue.' });
  let claims;
  try { claims = verifyToken(token); }
  catch (error) { return res.status(401).json({ code: error.name === 'TokenExpiredError' ? 'ACCESS_TOKEN_EXPIRED' : 'ACCESS_TOKEN_INVALID', message: 'Access token is invalid or expired.' }); }
  if (!mongoose.isValidObjectId(claims.sub) || !mongoose.isValidObjectId(claims.sid)) return res.status(401).json({ message: 'Invalid session.' });
  try {
    const user = await User.findById(claims.sub);
    const session = await RefreshSession.exists({ _id: claims.sid, user: claims.sub, expiresAt: { $gt: new Date() } });
    if (!user || !session || user.tokenVersion !== claims.version) return res.status(401).json({ message: 'Please sign in again.' });
    req.user = user;
    res.set('Cache-Control', 'no-store');
    next();
  } catch (error) { next(error); }
}
export function me(req, res) { res.json({ user: publicUser(req.user) }); }
export async function logout(req, res) {
  await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
  await RefreshSession.deleteMany({ user: req.user._id });
  res.status(204).end();
}
