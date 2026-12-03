'use strict';
const { z } = require('zod');
const { HELPER_STATUS_STEPS, BOOKING_STATUSES, PAYMENT_METHODS, WALLET_PROVIDERS, LIMITS } = require('../config/constants');
const { trimmed, withPaging, objectId } = require('./common');

const list = withPaging({ status: z.enum(BOOKING_STATUSES).optional() });
const status = z.object({ status: z.enum(HELPER_STATUS_STEPS), note: z.string().trim().max(300).optional(), occurrenceIndex: z.number().int().min(0).max(LIMITS.MAX_OCCURRENCES - 1).optional() });
const note = z.object({ text: trimmed(1, 500) });
const reportProblem = z.object({ reason: trimmed(3, 120), details: z.string().trim().max(1000).default('') });
const cancel = z.object({ reason: trimmed(3, 300) });
const paymentMethod = z.object({ method: z.enum(PAYMENT_METHODS), walletProvider: z.enum(WALLET_PROVIDERS).optional() })
  .superRefine((v, ctx) => {
    if (v.method === 'mobile_wallet' && !v.walletProvider) ctx.addIssue({ code: 'custom', path: ['walletProvider'], message: 'Choose esewa or khalti' });
  });
const review = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().trim().max(LIMITS.REVIEW_COMMENT_MAX).default('') });
const proofParams = z.object({ id: objectId, index: z.coerce.number().int().min(0).max(LIMITS.MAX_PROOF_PHOTOS - 1) });

module.exports = { list, status, note, reportProblem, cancel, paymentMethod, review, proofParams };
