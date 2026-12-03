'use strict';
const mongoose = require('mongoose');
const { LIMITS } = require('../config/constants');

const settingSchema = new mongoose.Schema({
  key: { type: String, default: 'global', unique: true }, // singleton
  commissionRate: { type: Number, required: true, min: LIMITS.COMMISSION_MIN, max: LIMITS.COMMISSION_MAX },
  proposalLimit: { type: Number, required: true, min: LIMITS.PROPOSAL_LIMIT_MIN, max: LIMITS.PROPOSAL_LIMIT_MAX },
  taskExpiryDays: { type: Number, required: true, min: LIMITS.EXPIRY_DAYS_MIN, max: LIMITS.EXPIRY_DAYS_MAX },
}, { timestamps: true });

module.exports = mongoose.model('Setting', settingSchema);
