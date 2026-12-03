'use strict';
const crypto = require('crypto');

const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const hmac = (secret, v) => crypto.createHmac('sha256', secret).update(String(v)).digest('hex');
const randomOtp = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

module.exports = { sha256, hmac, randomOtp, safeEqual };
