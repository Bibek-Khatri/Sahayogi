'use strict';
const mongoose = require('mongoose');
const { DIRECTIONS } = require('../config/constants');

const { Schema } = mongoose;
const reviewSchema = new Schema({
  booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  helper: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  direction: { type: String, enum: DIRECTIONS, default: 'customer_to_helper' },
  rating: { type: Number, required: true, min: 1, max: 5 },
  comment: { type: String, maxlength: 500, default: '' },
}, { timestamps: true });

// One review per booking per direction (public customer->helper and private helper->customer).
reviewSchema.index({ booking: 1, direction: 1 }, { unique: true });
reviewSchema.index({ helper: 1, direction: 1, createdAt: -1 });

module.exports = mongoose.model('Review', reviewSchema);
