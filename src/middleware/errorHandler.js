'use strict';
const { ZodError } = require('zod');
const env = require('../config/environment');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { fail } = require('../utils/responseHandler');
const { removeFiles } = require('../utils/files');

const notFound = (req, _res, next) => next(ApiError.notFound('ROUTE_NOT_FOUND', `Route not found: ${req.method} ${req.originalUrl}`));

function errorHandler(err, req, res, _next) {
  if (req.uploaded && req.uploaded.length) removeFiles(req.uploaded); // never keep files of a failed request
  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Something went wrong';
  let details = [];

  if (err instanceof ApiError) {
    ({ status, code, message } = err);
    details = err.details === undefined ? [] : err.details;
  } else if (err instanceof ZodError) {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Request validation failed';
    details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
  } else if (err.type === 'entity.parse.failed') {
    status = 400; code = 'INVALID_JSON'; message = 'Request body is not valid JSON';
  } else if (err.type === 'entity.too.large') {
    status = 413; code = 'PAYLOAD_TOO_LARGE'; message = 'Request body is too large';
  } else if (err.name === 'ValidationError') {
    status = 400; code = 'VALIDATION_ERROR'; message = 'Request validation failed';
    details = Object.values(err.errors || {}).map((e) => ({ field: e.path, message: e.message }));
  } else if (err.name === 'CastError') {
    status = 400; code = 'INVALID_ID'; message = 'Invalid identifier';
  } else if (err.code === 11000) {
    status = 409; code = 'DUPLICATE'; message = 'A record with these values already exists';
  }

  if (status >= 500) {
    logger.error(err);
    if (env.NODE_ENV !== 'production') message = err.message || message;
  }
  return fail(res, status, code, message, details);
}

module.exports = { errorHandler, notFound };
