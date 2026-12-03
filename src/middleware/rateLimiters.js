'use strict';
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');
const { normalizePhone } = require('../utils/phone');
const { fail } = require('../utils/responseHandler');

// Skipped under jest unless a test opts in with ENABLE_RATE_LIMITS=true.
const skip = () => process.env.NODE_ENV === 'test' && process.env.ENABLE_RATE_LIMITS !== 'true';
const handler = (_req, res) => fail(res, 429, 'RATE_LIMITED', 'Too many requests, please try again later.');
const base = { standardHeaders: 'draft-7', legacyHeaders: false, skip, handler };

const globalLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 300 });
const authLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 20 });
/** 5 OTP-sending requests per 10 minutes, keyed by the phone in the body (falls back to the client IP). */
const otpLimiter = rateLimit({
  ...base,
  windowMs: 10 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => {
    const phone = normalizePhone(req.body && req.body.phone);
    return phone ? `phone:${phone}` : ipKeyGenerator(req.ip);
  },
});

module.exports = { globalLimiter, authLimiter, otpLimiter };
