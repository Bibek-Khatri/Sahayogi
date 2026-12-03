'use strict';
const mongoose = require('mongoose');

const { Schema } = mongoose;
const slot = new Schema({
  day: { type: String, enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], required: true },
  from: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
  to: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true },
}, { _id: false });

const helperProfileSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  skills: { type: [String], default: [] },
  serviceAreas: { type: [String], default: [] },
  bio: { type: String, maxlength: 500, default: '' },
  availability: {
    isAvailable: { type: Boolean, default: true },
    slots: { type: [slot], default: [] },
  },
  ratingAverage: { type: Number, default: 0 },
  ratingCount: { type: Number, default: 0 },
  completedTasks: { type: Number, default: 0 },
  badges: {
    identity: { type: Boolean, default: false },
    reference: { type: Boolean, default: false },
    police_clearance: { type: Boolean, default: false },
    healthcare_qualification: { type: Boolean, default: false },
  },
}, { timestamps: true });

helperProfileSchema.index({ skills: 1 });
helperProfileSchema.index({ serviceAreas: 1 });

module.exports = mongoose.model('HelperProfile', helperProfileSchema);
