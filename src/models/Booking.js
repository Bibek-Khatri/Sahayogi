'use strict';
const mongoose = require('mongoose');
const { BOOKING_STATUSES } = require('../config/constants');

const { Schema } = mongoose;
const history = new Schema({ status: String, at: Date, note: String, by: String }, { _id: false });
const occurrence = new Schema({
  date: Date,
  status: { type: String, default: 'accepted' },
  statusHistory: [history],
  checkInAt: Date,
  completedAt: Date,
}, { _id: false });

const bookingSchema = new Schema({
  task: { type: Schema.Types.ObjectId, ref: 'Task', required: true, unique: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  helper: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  proposal: { type: Schema.Types.ObjectId, ref: 'Proposal', required: true, unique: true },
  agreedPrice: { type: Number, required: true },
  status: { type: String, enum: BOOKING_STATUSES, default: 'accepted' },
  statusHistory: [history],
  checkInAt: Date,
  completedAt: Date,
  confirmedAt: Date,
  autoConfirmDeadline: Date,
  notes: [{ by: { type: Schema.Types.ObjectId, ref: 'User' }, text: String, at: Date, _id: false }],
  proofPhotos: [{ path: String, mime: String, at: Date, _id: false }],
  cancellation: { by: { type: Schema.Types.ObjectId, ref: 'User' }, reason: String, at: Date, _id: false },
  occurrences: [occurrence],
}, { timestamps: true });

bookingSchema.index({ customer: 1, status: 1, createdAt: -1 });
bookingSchema.index({ helper: 1, status: 1, createdAt: -1 });
bookingSchema.index({ status: 1, autoConfirmDeadline: 1 });

module.exports = mongoose.model('Booking', bookingSchema);
