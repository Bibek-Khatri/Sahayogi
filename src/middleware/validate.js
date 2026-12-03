'use strict';

/** validate({ params, query, body }) - replaces each part with the parsed zod result. */
module.exports = (schemas) => (req, _res, next) => {
  try {
    ['params', 'query', 'body'].forEach((k) => {
      if (schemas[k]) req[k] = schemas[k].parse(req[k] === undefined ? {} : req[k]);
    });
    next();
  } catch (err) {
    next(err);
  }
};
