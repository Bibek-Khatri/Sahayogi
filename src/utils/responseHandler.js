'use strict';

const ok = (res, data, status = 200) => res.status(status).json({ success: true, data });
const created = (res, data) => ok(res, data, 201);
const list = (res, items, { page, limit, total }) =>
  res.status(200).json({ success: true, data: items, meta: { page, limit, total, pages: Math.ceil(total / limit) || 0 } });
const withMeta = (res, data, { page, limit, total }) =>
  res.status(200).json({ success: true, data, meta: { page, limit, total, pages: Math.ceil(total / limit) || 0 } });
const fail = (res, status, code, message, details = []) =>
  res.status(status).json({ success: false, error: { code, message, details } });

module.exports = { ok, created, list, withMeta, fail };
