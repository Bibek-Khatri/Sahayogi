
'use strict';

// Fix Node.js DNS resolution for MongoDB Atlas SRV records
const dns = require('node:dns');

dns.setServers([
  '8.8.8.8',
  '8.8.4.4'
]);

require('dotenv').config();

const http = require('http');
const logger = require('./src/utils/logger');

function boot() {
  if ((process.env.MONGODB_URI || '').includes('PASTE_YOUR')) {
    logger.warn('\n  Almost there! Open backend/.env and paste your MongoDB connection string into MONGODB_URI,\n  then run this command again.  (Tip: run "npm run setup" first if .env does not exist.)\n');
    process.exit(0);
  }

  let env;

  try {
    env = require('./src/config/environment');
  } catch (err) {
    logger.error(`${err.message}\n  Tip: run "npm run setup" to generate backend/.env with random secrets.`);
    process.exit(1);
  }

  return env;
}

async function main() {
  const env = boot();

  const { connect } = require('./src/config/database');
  const { createApp } = require('./src/app');
  const models = require('./src/models');
  const { ensureUploadDirs } = require('./src/utils/files');
  const { getSettings } = require('./src/services/settingsService');

  await connect(env.MONGODB_URI);

  await Promise.all(Object.values(models).map((m) => m.init()));

  ensureUploadDirs();

  await getSettings();

  await require('./src/services/authService').ensureAdmin();

  const app = createApp();
  const server = http.createServer(app);

  server.listen(env.PORT, () =>
    logger.info(`Sahayogi API listening on port ${env.PORT} (${env.NODE_ENV})`)
  );

  if (env.NODE_ENV === 'production' && env.OTP_DEV_MODE) {
    logger.warn('OTP_DEV_MODE is true in production: OTPs are returned in API responses. Set it to false.');
  }

  const shutdown = () => server.close(() => process.exit(0));

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  logger.error(err);
  process.exit(1);
});
