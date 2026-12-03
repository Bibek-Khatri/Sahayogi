'use strict';
const ApiError = require('../utils/ApiError');

/** NFR-SEC-03: role-based access on every protected route. */
const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return next(ApiError.forbidden('FORBIDDEN', 'You do not have permission to perform this action'));
  }
  return next();
};

module.exports = { requireRole };
