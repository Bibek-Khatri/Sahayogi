const crypto = require('crypto');
const fs = require('fs');
const mongoose = require('mongoose');
const models = require('../src/models');
const env = require('../src/config/environment');

beforeAll(async () => {
  mongoose.set('strictQuery', true);
  await mongoose.connect(process.env.MONGO_TEST_URI, { dbName: `t_${crypto.randomBytes(6).toString('hex')}` });
  await Promise.all(Object.values(models).map((m) => m.init()));
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  fs.rmSync(env.uploadRoot, { recursive: true, force: true });
});
