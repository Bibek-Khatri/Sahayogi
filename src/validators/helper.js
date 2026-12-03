'use strict';
const { z } = require('zod');
const { area, category } = require('./common');

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const slot = z.object({ day: z.enum(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']), from: time, to: time })
  .refine((s) => s.from < s.to, 'from must be before to');
const updateProfile = z.object({
  skills: z.array(category).min(1).max(10).optional(),
  serviceAreas: z.array(area).min(1).max(10).optional(),
  bio: z.string().trim().max(500).optional(),
  availability: z.object({ isAvailable: z.boolean().optional(), slots: z.array(slot).max(21).optional() }).optional(),
});

module.exports = { updateProfile };
