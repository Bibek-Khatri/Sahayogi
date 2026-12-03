'use strict';
const jwt = require('jsonwebtoken');
const env = require('../config/environment');
const { User } = require('../models');
const ApiError = require('../utils/ApiError');

async function authenticate(req, _res, next) {
  try {
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized('UNAUTHORIZED', 'Missing access token');
    let payload;
    try {
      payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
    } catch (e) {
      throw ApiError.unauthorized(e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN', 'Invalid or expired access token');
    }
    if (payload.type !== 'access') throw ApiError.unauthorized('INVALID_TOKEN', 'Invalid access token');
    const user = await User.findById(payload.sub).select('role status name').lean();
    if (!user || user.status === 'deleted' || user.status === 'pending_otp') throw ApiError.unauthorized('UNAUTHORIZED', 'Account not available');
    if (user.status === 'suspended') throw ApiError.forbidden('ACCOUNT_SUSPENDED', 'This account has been suspended');
    req.user = { id: String(user._id), role: user.role, name: user.name };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { authenticate };
