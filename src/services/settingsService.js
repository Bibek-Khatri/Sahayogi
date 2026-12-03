'use strict';
const env = require('../config/environment');
const { Setting } = require('../models');

const defaults = () => ({
  commissionRate: env.DEFAULT_COMMISSION_RATE,
  proposalLimit: env.DEFAULT_PROPOSAL_LIMIT,
  taskExpiryDays: env.DEFAULT_TASK_EXPIRY_DAYS,
});

/** Returns the singleton settings document (created from env defaults on first use). */
async function getSettings() {
  const opts = { upsert: true, new: true, lean: true, setDefaultsOnInsert: true };
  try {
    return await Setting.findOneAndUpdate({ key: 'global' }, { $setOnInsert: defaults() }, opts);
  } catch (err) {
    if (err.code === 11000) return Setting.findOne({ key: 'global' }).lean(); // concurrent first insert
    throw err;
  }
}

async function updateSettings(patch) {
  await getSettings();
  return Setting.findOneAndUpdate({ key: 'global' }, { $set: patch }, { new: true, runValidators: true, lean: true });
}

module.exports = { getSettings, updateSettings };
