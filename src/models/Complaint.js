'use strict';
const mongoose = require('mongoose');
const { COMPLAINT_STATUSES, COMPLAINT_SOURCES } = require('../config/constants');

const { Schema } = mongoose;
const complaintSchema = new Schema({
  reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  subjectUser: { type: Schema.Types.ObjectId, ref: 'User' },
  booking: { type: Schema.Types.ObjectId, ref: 'Booking' },
  reason: { type: String, required: true, maxlength: 120 },
  details: { type: String, maxlength: 1000, default: '' },
  status: { type: String, enum: COMPLAINT_STATUSES, default: 'open' },
  resolution: String,
  resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  resolvedAt: Date,
  source: { type: String, enum: COMPLAINT_SOURCES, default: 'user_report' },
}, { timestamps: true });

complaintSchema.index({ status: 1, createdAt: -1 });
complaintSchema.index({ reporter: 1, createdAt: -1 });
complaintSchema.index({ booking: 1, source: 1 });

module.exports = mongoose.model('Complaint', complaintSchema);
