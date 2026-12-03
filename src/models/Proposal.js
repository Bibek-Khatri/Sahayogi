'use strict';
const mongoose = require('mongoose');
const { PROPOSAL_STATUSES } = require('../config/constants');

const { Schema } = mongoose;
const proposalSchema = new Schema({
  task: { type: Schema.Types.ObjectId, ref: 'Task', required: true },
  helper: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  price: { type: Number, required: true, min: 50 },
  message: { type: String, maxlength: 500, default: '' },
  confirmedTime: { type: Boolean, default: true },
  availabilityNote: { type: String, maxlength: 200, default: '' },
  status: { type: String, enum: PROPOSAL_STATUSES, default: 'sent' },
}, { timestamps: true });

proposalSchema.index({ task: 1, helper: 1 }, { unique: true });
proposalSchema.index({ helper: 1, status: 1, createdAt: -1 });
proposalSchema.index({ task: 1, status: 1 });

module.exports = mongoose.model('Proposal', proposalSchema);
