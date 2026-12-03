'use strict';
const mongoose = require('mongoose');
const logger = require('../utils/logger');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Connects with retry; prints a friendly hint for the usual Atlas problems. */
async function connect(uri, { retries = 5, delayMs = 3000 } = {}) {
  mongoose.set('strictQuery', true);
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
      logger.info('MongoDB connected');
      return mongoose.connection;
    } catch (err) {
      logger.warn(`MongoDB connection failed (attempt ${attempt}/${retries}): ${err.message}`);
      if (attempt === retries) {
        logger.error('Could not reach MongoDB. Check MONGODB_URI, the password (URL-encode special characters) and that your IP is on the Atlas Network Access allow-list.');
        throw err;
      }
      await sleep(delayMs);
    }
  }
  return null;
}

module.exports = { connect };
