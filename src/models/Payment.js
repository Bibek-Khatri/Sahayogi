'use strict';
const mongoose = require('mongoose');
const { PAYMENT_METHODS, WALLET_PROVIDERS, PAYMENT_STATUSES } = require('../config/constants');

const { Schema } = mongoose;
const paymentSchema = new Schema({
  booking: { type: Schema.Types.ObjectId, ref: 'Booking', required: true, unique: true },
  customer: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  helper: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  agreedPrice: { type: Number, required: true },
  commissionRate: { type: Number, required: true },
  commissionAmount: { type: Number, required: true },
  helperPayout: { type: Number, required: true },
  method: { type: String, enum: PAYMENT_METHODS, default: 'cash' },
  walletProvider: { type: String, enum: WALLET_PROVIDERS },
  status: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
  paidAt: Date,
  receiptNumber: { type: String, required: true },
}, { timestamps: true });

paymentSchema.index({ customer: 1, status: 1, paidAt: -1 });
paymentSchema.index({ helper: 1, status: 1, paidAt: -1 });
paymentSchema.index({ receiptNumber: 1 });

module.exports = mongoose.model('Payment', paymentSchema);
