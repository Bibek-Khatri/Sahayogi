'use strict';

/** Accepts 96/97/98 + 8 digits, optionally with +977 / 977 prefix. Returns E.164 (+977XXXXXXXXXX) or null. */
function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  const m = /^(?:\+?977)?(9[678]\d{8})$/.exec(input.replace(/[\s-]/g, ''));
  return m ? `+977${m[1]}` : null;
}

module.exports = { normalizePhone };
