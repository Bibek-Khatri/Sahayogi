'use strict';
const { z } = require('zod');
const { area, password, trimmed } = require('./common');

const updateMe = z.object({
  name: trimmed(2, 80).optional(),
  email: z.string().trim().email().max(120).optional(),
  address: trimmed(1, 200).optional(),
  area: area.optional(),
});
const deleteMe = z.object({ password: z.string().min(1).max(72), confirm: z.literal(true) });

module.exports = { updateMe, deleteMe, password };
