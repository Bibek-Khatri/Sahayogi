'use strict';
const mongoose = require('mongoose');
const { CATEGORY_KEYS, TASK_STATUSES, SCHEDULE_TYPES, FREQUENCIES } = require('../config/constants');

const { Schema } = mongoose;
const taskSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  category: { type: String, enum: CATEGORY_KEYS, required: true },
  title: { type: String, required: true, maxlength: 120 },
  description: { type: String, required: true, maxlength: 1000 },
  scheduledAt: { type: Date, required: true },
  scheduleType: { type: String, enum: SCHEDULE_TYPES, default: 'one_time' },
  recurrence: { frequency: { type: String, enum: FREQUENCIES }, endDate: Date, _id: false },
  area: { type: String, required: true },
  address: { type: String, maxlength: 200 }, // private until a booking exists
  budget: { type: Number, required: true, min: 50 },
  status: { type: String, enum: TASK_STATUSES, default: 'open' },
  proposalCount: { type: Number, default: 0 }, // number of ACTIVE (sent/shortlisted) proposals
  acceptedProposal: { type: Schema.Types.ObjectId, ref: 'Proposal' },
  expiresAt: { type: Date, required: true },
  invitedHelpers: [{ type: Schema.Types.ObjectId, ref: 'User' }],
}, { timestamps: true });

taskSchema.index({ status: 1, category: 1, area: 1, scheduledAt: 1 });
taskSchema.index({ customer: 1, status: 1, createdAt: -1 });
taskSchema.index({ status: 1, expiresAt: 1 });

module.exports = mongoose.model('Task', taskSchema);
