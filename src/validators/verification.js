'use strict';
const { z } = require('zod');
const { BADGES, VERIFICATION_LABELS, VERIFICATION_STATUSES } = require('../config/constants');
const { phone, trimmed, withPaging } = require('./common');

const labels = z.preprocess(
  (v) => (v === undefined ? [] : (Array.isArray(v) ? v : String(v).split(',').map((s) => s.trim()).filter(Boolean))),
  z.array(z.enum(VERIFICATION_LABELS)).max(4),
);

const submit = z.object({
  type: z.enum(BADGES),
  labels,
  documentNumber: trimmed(1, 60).optional(),
  referenceName: trimmed(2, 80).optional(),
  referencePhone: phone.optional(),
  referenceRelation: trimmed(2, 60).optional(),
});
const reject = z.object({ reason: trimmed(3, 300) });
const adminList = withPaging({ status: z.enum(VERIFICATION_STATUSES).optional(), type: z.enum(BADGES).optional() });
const fileParams = z.object({ itemId: z.string().regex(/^[0-9a-fA-F]{24}$/), fileIndex: z.coerce.number().int().min(0).max(3) });

module.exports = { submit, reject, adminList, fileParams };
