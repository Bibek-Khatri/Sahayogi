'use strict';
const mongoose = require('mongoose');
const { BADGES, VERIFICATION_STATUSES } = require('../config/constants');

const { Schema } = mongoose;
const verificationSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: BADGES, required: true },
  files: [{ path: String, mime: String, label: String, size: Number, _id: false }],
  referenceContact: { name: String, phone: String, relation: String, _id: false },
  documentNumber: { type: String, maxlength: 60 },
  status: { type: String, enum: VERIFICATION_STATUSES, default: 'pending' },
  reviewer: { type: Schema.Types.ObjectId, ref: 'User' },
  reason: String,
  reviewedAt: Date,
}, { timestamps: true });

// Only one pending/approved item per (user,type); rejected ones can be resubmitted.
verificationSchema.index({ user: 1, type: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['pending', 'approved'] } } });
verificationSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('VerificationItem', verificationSchema);
