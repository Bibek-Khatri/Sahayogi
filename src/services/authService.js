'use strict';
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuid } = require('uuid');
const env = require('../config/environment');
const { User, HelperProfile } = require('../models');
const { LIMITS } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const { sha256 } = require('../utils/crypto');
const { ageFrom } = require('../utils/dates');
const { normalizePhone } = require('../utils/phone');
const serializers = require('../utils/serializers');
const otpService = require('./otpService');

const hash = (pw) => bcrypt.hash(pw, env.BCRYPT_COST);

/** Signs an access + refresh pair and stores the refresh hash (max 10 concurrent sessions). */
async function issueTokens(user) {
  const accessToken = jwt.sign({ sub: String(user._id), role: user.role, type: 'access' }, env.JWT_ACCESS_SECRET, { expiresIn: env.ACCESS_TOKEN_TTL });
  const refreshToken = jwt.sign({ sub: String(user._id), jti: uuid(), type: 'refresh' }, env.JWT_REFRESH_SECRET, { expiresIn: env.REFRESH_TOKEN_TTL });
  await User.updateOne({ _id: user._id }, { $push: { refreshTokenHashes: { $each: [sha256(refreshToken)], $slice: -LIMITS.MAX_SESSIONS } } });
  return { accessToken, refreshToken };
}

async function session(user) {
  const profile = user.role === 'helper' ? await HelperProfile.findOne({ user: user._id }).lean() : null;
  return {
    user: serializers.user(user, serializers.selfCtx(user._id)),
    ...(profile ? { helperProfile: serializers.helperProfile(profile) } : {}),
    ...(await issueTokens(user)),
  };
}

/** FR-ACC-01/02/05/07. Creates (or refreshes) a pending account and sends an OTP. */
async function register(data) {
  if (data.role === 'helper' && ageFrom(data.dateOfBirth) < LIMITS.MIN_HELPER_AGE) {
    throw ApiError.badRequest('UNDERAGE_HELPER', `Helpers must be at least ${LIMITS.MIN_HELPER_AGE} years old`);
  }
  if (env.EMAIL_PROVIDER !== 'none' && !data.email) throw ApiError.badRequest('EMAIL_REQUIRED', 'An email address is required');
  const existing = await User.findOne({ phone: data.phone });
  if (existing && existing.status !== 'pending_otp') throw ApiError.conflict('PHONE_TAKEN', 'This phone number is already registered');
  if (data.email && await User.exists({ email: data.email.toLowerCase(), phone: { $ne: data.phone }, status: { $nin: ['pending_otp', 'deleted'] } })) {
    throw ApiError.conflict('EMAIL_TAKEN', 'This email address is already registered');
  }
  const fields = {
    role: data.role, name: data.name, phone: data.phone, passwordHash: await hash(data.password),
    dateOfBirth: data.dateOfBirth, email: data.email ? data.email.toLowerCase() : undefined, area: data.area, status: 'pending_otp',
  };
  const user = existing
    ? await User.findByIdAndUpdate(existing._id, fields, { new: true })
    : await User.create(fields);
  if (data.role === 'helper') {
    await HelperProfile.findOneAndUpdate({ user: user._id }, { skills: data.skills, serviceAreas: data.serviceAreas }, { upsert: true, setDefaultsOnInsert: true });
  } else if (existing && existing.role === 'helper') {
    await HelperProfile.deleteOne({ user: user._id });
  }
  const otp = await otpService.issue(data.phone, 'register', user.email);
  return { userId: String(user._id), phone: user.phone, otpSent: true, ...otp };
}

async function verifyRegistration({ phone, code }) {
  const user = await User.findOne({ phone });
  if (!user || user.status !== 'pending_otp') throw ApiError.badRequest('OTP_EXPIRED', 'The code has expired or was never requested');
  await otpService.verify(phone, 'register', code);
  user.status = 'active';
  user.lastLoginAt = new Date();
  await user.save();
  return session(user);
}

async function resendOtp({ phone }) {
  const user = await User.findOne({ phone }).select('status email').lean();
  if (!user || user.status !== 'pending_otp') return { otpSent: true }; // no account enumeration
  return { otpSent: true, ...(await otpService.issue(phone, 'register', user.email)) };
}

/** Finds a user by phone, or by e-mail (only accounts that can actually sign in). */
async function findByIdentity({ phone, email }) {
  if (phone) return User.findOne({ phone });
  if (email) return User.findOne({ email: email.toLowerCase(), status: { $in: ['active', 'suspended'] } });
  return null;
}

function assertLoginAllowed(user) {
  if (user.status === 'suspended') throw ApiError.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
  if (user.status === 'pending_otp') throw ApiError.forbidden('PHONE_NOT_VERIFIED', 'Verify your phone number with the OTP first');
  if (user.status !== 'active') throw ApiError.unauthorized('INVALID_CREDENTIALS', 'Invalid phone number or password');
  if (user.lockUntil && user.lockUntil > new Date()) {
    const retryAfterSeconds = Math.ceil((user.lockUntil - new Date()) / 1000);
    throw new ApiError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.', { retryAfterSeconds });
  }
}

/** FR-ACC-03 + NFR-SEC-02: 5 failures lock the account for 15 minutes. */
async function login({ phone, email, password }) {
  const user = await findByIdentity({ phone, email });
  if (!user) throw ApiError.unauthorized('INVALID_CREDENTIALS', 'Invalid phone number or password');
  assertLoginAllowed(user);
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    const updated = await User.findByIdAndUpdate(user._id, { $inc: { failedLoginCount: 1 } }, { new: true });
    if (updated.failedLoginCount >= LIMITS.LOGIN_FAIL_THRESHOLD) {
      const lockUntil = new Date(Date.now() + LIMITS.LOCK_MINUTES * 60000);
      await User.updateOne({ _id: user._id }, { $set: { lockUntil, failedLoginCount: 0 } });
      throw new ApiError(423, 'ACCOUNT_LOCKED', 'Too many failed attempts. Try again later.', { retryAfterSeconds: LIMITS.LOCK_MINUTES * 60 });
    }
    throw ApiError.unauthorized('INVALID_CREDENTIALS', 'Invalid phone number or password', { attemptsLeft: LIMITS.LOGIN_FAIL_THRESHOLD - updated.failedLoginCount });
  }
  user.failedLoginCount = 0;
  user.lockUntil = undefined;
  user.lastLoginAt = new Date();
  await user.save();
  return session(user);
}

async function requestLoginOtp({ phone, email }) {
  const user = await findByIdentity({ phone, email });
  if (!user || user.status !== 'active') return { otpSent: true }; // no account enumeration
  // OTP records are always keyed by the account's phone, whichever identifier the user typed.
  return { otpSent: true, ...(await otpService.issue(user.phone, 'login', user.email)) };
}

async function verifyLoginOtp({ phone, email, code }) {
  const user = await findByIdentity({ phone, email });
  if (!user) throw ApiError.badRequest('OTP_EXPIRED', 'The code has expired or was never requested');
  assertLoginAllowed(user);
  await otpService.verify(user.phone, 'login', code);
  user.lastLoginAt = new Date();
  await user.save();
  return session(user);
}

/** Rotates the refresh token. A token that is valid but no longer stored = reuse -> revoke every session. */
async function refresh(refreshToken) {
  let payload;
  try {
    payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
  } catch {
    throw ApiError.unauthorized('INVALID_TOKEN', 'Invalid or expired refresh token');
  }
  if (payload.type !== 'refresh') throw ApiError.unauthorized('INVALID_TOKEN', 'Invalid refresh token');
  const h = sha256(refreshToken);
  const claimed = await User.findOneAndUpdate({ _id: payload.sub, refreshTokenHashes: h }, { $pull: { refreshTokenHashes: h } }, { new: true });
  if (!claimed) {
    await User.updateOne({ _id: payload.sub }, { $set: { refreshTokenHashes: [] } });
    throw ApiError.unauthorized('TOKEN_REUSED', 'Refresh token was already used; please log in again');
  }
  if (claimed.status === 'suspended') throw ApiError.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
  if (claimed.status !== 'active') throw ApiError.unauthorized('UNAUTHORIZED', 'Account not available');
  return issueTokens(claimed);
}

async function logout(refreshToken) {
  try {
    const payload = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET);
    await User.updateOne({ _id: payload.sub }, { $pull: { refreshTokenHashes: sha256(refreshToken) } });
  } catch { /* logout is always successful */ }
  return { loggedOut: true };
}

async function forgotPassword({ phone }) {
  const user = await User.findOne({ phone }).select('status email').lean();
  if (!user || user.status !== 'active') return { otpSent: true };
  return { otpSent: true, ...(await otpService.issue(phone, 'reset', user.email)) };
}

async function resetPassword({ phone, code, newPassword }) {
  const user = await User.findOne({ phone });
  if (!user || user.status !== 'active') throw ApiError.badRequest('OTP_EXPIRED', 'The code has expired or was never requested');
  await otpService.verify(phone, 'reset', code);
  user.passwordHash = await hash(newPassword);
  user.failedLoginCount = 0;
  user.lockUntil = undefined;
  user.refreshTokenHashes = [];
  await user.save();
  return { passwordReset: true };
}

async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId);
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw ApiError.badRequest('WRONG_PASSWORD', 'Current password is incorrect');
  user.passwordHash = await hash(newPassword);
  user.refreshTokenHashes = [];
  await user.save();
  return issueTokens(user); // other sessions are revoked; this one continues
}

/** Boot-time: make sure an administrator exists (from ADMIN_* env). */
async function ensureAdmin() {
  if (await User.exists({ role: 'admin' })) return null;
  return User.create({
    role: 'admin', name: 'Sahayogi Admin', phone: normalizePhone(env.ADMIN_PHONE), passwordHash: await hash(env.ADMIN_PASSWORD), status: 'active',
  });
}

module.exports = {
  register, verifyRegistration, resendOtp, login, requestLoginOtp, verifyLoginOtp, refresh, logout,
  forgotPassword, resetPassword, changePassword, ensureAdmin, hash,
};