'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, list } = require('../utils/responseHandler');
const svc = require('../services/notificationService');

module.exports = {
  list: asyncHandler(async (req, res) => {
    const { page, limit, unread } = req.query;
    const { rows, total } = await svc.list(req.user.id, { skip: (page - 1) * limit, limit, unread });
    return list(res, rows, { page, limit, total });
  }),
  read: asyncHandler(async (req, res) => ok(res, await svc.markRead(req.user.id, req.params.id))),
  readAll: asyncHandler(async (req, res) => ok(res, await svc.markAllRead(req.user.id))),
  unreadCount: asyncHandler(async (req, res) => ok(res, await svc.unreadCount(req.user.id))),
};
