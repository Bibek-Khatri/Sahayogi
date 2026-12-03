'use strict';
const mongoose = require('mongoose');
const { ROLES, USER_STATUSES } = require('../config/constants');

const userSchema = new mongoose.Schema({
  role: { type: String, enum: ROLES, required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  phone: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true },
  dateOfBirth: Date,
  email: { type: String, trim: true, lowercase: true, maxlength: 120 },
  avatarPath: String,
  address: { type: String, trim: true, maxlength: 200 },
  area: String,
  status: { type: String, enum: USER_STATUSES, default: 'pending_otp' },
  failedLoginCount: { type: Number, default: 0 },
  lockUntil: Date,
  cancellationCount: { type: Number, default: 0 },
  refreshTokenHashes: { type: [String], default: [] },
  pushToken: String,
  deletionRequestedAt: Date,
  suspendedReason: String,
  lastLoginAt: Date,
}, { timestamps: true });

userSchema.index({ role: 1, status: 1, createdAt: -1 });
userSchema.index({ name: 1 });

module.exports = mongoose.model('User', userSchema);
