'use strict';
const { z } = require('zod');
const { LIMITS, FREQUENCIES, SCHEDULE_TYPES, TASK_STATUSES, PROPOSAL_STATUSES } = require('./../config/constants');
const { area, category, trimmed, withPaging } = require('./common');

const budget = z.number().int().min(LIMITS.MIN_PRICE).max(LIMITS.MAX_PRICE);
const future = z.coerce.date().refine((d) => d.getTime() > Date.now(), 'Must be in the future');
const recurrence = z.object({ frequency: z.enum(FREQUENCIES), endDate: z.coerce.date() });

const create = z.object({
  category,
  title: trimmed(3, 120).optional(),
  description: trimmed(5, LIMITS.TASK_DESCRIPTION_MAX),
  scheduledAt: future,
  scheduleType: z.enum(SCHEDULE_TYPES).default('one_time'),
  recurrence: recurrence.optional(),
  area,
  address: trimmed(3, 200),
  budget,
}).superRefine((v, ctx) => {
  if (v.scheduleType === 'recurring') {
    if (!v.recurrence) ctx.addIssue({ code: 'custom', path: ['recurrence'], message: 'Recurring tasks need a frequency and end date' });
    else if (v.recurrence.endDate <= v.scheduledAt) ctx.addIssue({ code: 'custom', path: ['recurrence', 'endDate'], message: 'End date must be after the start' });
  }
}).transform((v) => (v.scheduleType === 'one_time' ? { ...v, recurrence: undefined } : v));

const update = z.object({
  title: trimmed(3, 120).optional(),
  description: trimmed(5, LIMITS.TASK_DESCRIPTION_MAX).optional(),
  scheduledAt: future.optional(),
  scheduleType: z.enum(SCHEDULE_TYPES).optional(),
  recurrence: recurrence.optional(),
  area: area.optional(),
  address: trimmed(3, 200).optional(),
  budget: budget.optional(),
});

const mine = withPaging({ status: z.enum(TASK_STATUSES).optional() });
const feed = withPaging({
  category: category.optional(),
  area: area.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: z.enum(['newest', 'soonest', 'budget_high', 'budget_low']).default('newest'),
});
const inviteParams = z.object({ id: z.string().regex(/^[0-9a-fA-F]{24}$/), helperId: z.string().regex(/^[0-9a-fA-F]{24}$/) });

const proposalCreate = z.object({
  price: budget,
  message: z.string().trim().max(LIMITS.PROPOSAL_MESSAGE_MAX).default(''),
  confirmedTime: z.boolean().default(true),
  availabilityNote: z.string().trim().max(200).optional(),
});
const proposalUpdate = z.object({
  price: budget.optional(),
  message: z.string().trim().max(LIMITS.PROPOSAL_MESSAGE_MAX).optional(),
  confirmedTime: z.boolean().optional(),
  availabilityNote: z.string().trim().max(200).optional(),
}).refine((v) => Object.keys(v).length > 0, 'Provide at least one field to change');
const proposalList = withPaging({ sort: z.enum(['newest', 'price', 'rating', 'completed']).default('newest'), status: z.enum(PROPOSAL_STATUSES).optional() });
const proposalMine = withPaging({ status: z.enum(PROPOSAL_STATUSES).optional() });

module.exports = { create, update, mine, feed, inviteParams, proposalCreate, proposalUpdate, proposalList, proposalMine };
