const os = require('os');
const path = require('path');

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: '0',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/unused',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
  OTP_DEV_MODE: 'true',
  BCRYPT_COST: '4',
  MAX_UPLOAD_MB: '1',
  UPLOAD_DIR: path.join(os.tmpdir(), `sahayogi-test-uploads-${process.pid}`),
  ADMIN_PHONE: '+9779800000000',
  ADMIN_PASSWORD: 'Admin@12345',
});
