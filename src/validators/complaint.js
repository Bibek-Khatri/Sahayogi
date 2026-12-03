'use strict';
const { z } = require('zod');
const { COMPLAINT_STATUSES, COMPLAINT_SOURCES, PROPOSAL_STATUSES, TASK_STATUSES, BOOKING_STATUSES, PAYMENT_STATUSES, PAYMENT_METHODS, ROLES, USER_STATUSES, CATEGORY_KEYS, LIMITS } = require('../config/constants');
const { objectId, trimmed, withPaging } = require('./common');

const create = z.object({ subjectUserId: objectId.optional(), bookingId: objectId.optional(), reason: trimmed(3, 120), details: z.string().trim().max(1000).default('') });
const mine = withPaging({ status: z.enum(COMPLAINT_STATUSES).optional() });

const adminComplaints = withPaging({ status: z.enum(COMPLAINT_STATUSES).optional(), source: z.enum(COMPLAINT_SOURCES).optional() });
const adminComplaintUpdate = z.object({
  status: z.enum(['in_review', 'resolved', 'dismissed']),
  resolution: z.string().trim().min(3).max(1000).optional(),
  bookingOutcome: z.enum(['confirm', 'cancel']).optional(),
}).superRefine((v, ctx) => {
  if (['resolved', 'dismissed'].includes(v.status) && !v.resolution) ctx.addIssue({ code: 'custom', path: ['resolution'], message: 'A resolution is required when closing a complaint' });
  if (v.bookingOutcome && v.status !== 'resolved') ctx.addIssue({ code: 'custom', path: ['bookingOutcome'], message: 'A booking outcome needs status "resolved"' });
});

const adminUsers = withPaging({ q: z.string().trim().max(60).optional(), role: z.enum(ROLES).optional(), status: z.enum(USER_STATUSES).optional() });
const suspend = z.object({ reason: z.string().trim().max(200).optional() });
const adminTasks = withPaging({ status: z.enum(TASK_STATUSES).optional(), category: z.enum(CATEGORY_KEYS).optional(), customer: objectId.optional() });
const adminProposals = withPaging({ status: z.enum(PROPOSAL_STATUSES).optional(), task: objectId.optional(), helper: objectId.optional() });
const adminBookings = withPaging({ status: z.enum(BOOKING_STATUSES).optional() });
const adminPayments = withPaging({ status: z.enum(PAYMENT_STATUSES).optional(), method: z.enum(PAYMENT_METHODS).optional() });
const settings = z.object({
  commissionRate: z.number().min(LIMITS.COMMISSION_MIN, 'Commission must be between 0.10 and 0.15').max(LIMITS.COMMISSION_MAX, 'Commission must be between 0.10 and 0.15').transform((n) => Math.round(n * 10000) / 10000).optional(),
  proposalLimit: z.number().int().min(LIMITS.PROPOSAL_LIMIT_MIN).max(LIMITS.PROPOSAL_LIMIT_MAX).optional(),
  taskExpiryDays: z.number().int().min(LIMITS.EXPIRY_DAYS_MIN).max(LIMITS.EXPIRY_DAYS_MAX).optional(),
}).refine((v) => Object.keys(v).length > 0, 'Provide at least one setting to change');

module.exports = { create, mine, adminComplaints, adminComplaintUpdate, adminUsers, suspend, adminTasks, adminProposals, adminBookings, adminPayments, settings };
