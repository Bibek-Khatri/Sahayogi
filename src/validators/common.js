'use strict';
const { z } = require('zod');
const { normalizePhone } = require('../utils/phone');
const { AREAS, CATEGORY_KEYS } = require('../config/constants');

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid id');
const idParam = z.object({ id: objectId });
const pagination = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
const paginationQuery = z.object(pagination);
const withPaging = (shape) => z.object({ ...pagination, ...shape });

const phone = z.string().transform((v) => normalizePhone(v)).refine((v) => v !== null, 'Invalid Nepali mobile number (96/97/98 + 8 digits, optional +977)');
const password = z.string().min(8, 'At least 8 characters').max(72)
  .regex(/[A-Za-z]/, 'Must contain a letter').regex(/\d/, 'Must contain a number');
const otpCode = z.string().regex(/^\d{6}$/, 'Code must be 6 digits');

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'Invalid date')
  .transform((s) => new Date(`${s}T00:00:00.000Z`));

const AREA_MAP = new Map(AREAS.map((a) => [a.toLowerCase(), a]));
const area = z.string().trim().transform((v) => AREA_MAP.get(v.toLowerCase())).refine((v) => !!v, `Area must be one of: ${AREAS.join(', ')}`);
const category = z.enum(CATEGORY_KEYS);

const trimmed = (min, max) => z.string().trim().min(min).max(max);

module.exports = { objectId, idParam, pagination, paginationQuery, withPaging, phone, password, otpCode, dateOnly, area, category, trimmed };
