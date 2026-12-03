'use strict';
const env = require('../config/environment');
const { Otp } = require('../models');
const { LIMITS } = require('../config/constants');
const { hmac, randomOtp, safeEqual } = require('../utils/crypto');
const ApiError = require('../utils/ApiError');
const consoleProvider = require('../providers/otp/console');
const sparrowProvider = require('../providers/otp/sparrow');

const provider = () => (env.SMS_PROVIDER === 'sparrow' && env.SPARROW_TOKEN ? sparrowProvider : consoleProvider);
const hashCode = (phone, purpose, code) => hmac(env.JWT_ACCESS_SECRET, `${phone}:${purpose}:${code}`);

/** Issues a new OTP (60 s resend cooldown). Returns { devOtp } only when OTP_DEV_MODE=true. */
async function issue(phone, purpose) {
  const now = new Date();
  const existing = await Otp.findOne({ phone, purpose }).select('sentAt').lean();
  if (existing) {
    const wait = LIMITS.OTP_COOLDOWN_SECONDS - Math.floor((now - existing.sentAt) / 1000);
    if (wait > 0) throw new ApiError(429, 'OTP_COOLDOWN', `Please wait ${wait}s before requesting another code`, { retryAfterSeconds: wait });
  }
  const code = randomOtp();
  await Otp.findOneAndUpdate(
    { phone, purpose },
    { codeHash: hashCode(phone, purpose, code), expiresAt: new Date(now.getTime() + env.OTP_TTL_MINUTES * 60000), attempts: 0, sentAt: now },
    { upsert: true },
  );
  await provider().send(phone, `Your Sahayogi code is ${code}. It expires in ${env.OTP_TTL_MINUTES} minutes.`);
  return env.OTP_DEV_MODE ? { devOtp: code } : {};
}

/** Verifies and consumes an OTP. Max 5 attempts, 5-minute expiry (NFR-SEC-02). */
async function verify(phone, purpose, code) {
  const now = new Date();
  const doc = await Otp.findOneAndUpdate(
    { phone, purpose, expiresAt: { $gt: now }, attempts: { $lt: LIMITS.OTP_MAX_ATTEMPTS } },
    { $inc: { attempts: 1 } },
    { new: true },
  );
  if (!doc) {
    const stale = await Otp.findOne({ phone, purpose }).lean();
    if (stale && stale.expiresAt > now) throw new ApiError(429, 'OTP_ATTEMPTS_EXCEEDED', 'Too many wrong codes. Request a new code.');
    throw ApiError.badRequest('OTP_EXPIRED', 'The code has expired or was never requested');
  }
  if (!safeEqual(doc.codeHash, hashCode(phone, purpose, code))) {
    throw ApiError.badRequest('OTP_INVALID', 'Incorrect code', { attemptsLeft: LIMITS.OTP_MAX_ATTEMPTS - doc.attempts });
  }
  await Otp.deleteOne({ _id: doc._id });
  return true;
}

module.exports = { issue, verify };
