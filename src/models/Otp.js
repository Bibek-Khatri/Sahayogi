'use strict';
const mongoose = require('mongoose');
const { OTP_PURPOSES } = require('../config/constants');

const otpSchema = new mongoose.Schema({
  phone: { type: String, required: true },
  purpose: { type: String, enum: OTP_PURPOSES, required: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, default: 0 },
  sentAt: { type: Date, default: Date.now },
}, { timestamps: true });

otpSchema.index({ phone: 1, purpose: 1 }, { unique: true });
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('Otp', otpSchema);
