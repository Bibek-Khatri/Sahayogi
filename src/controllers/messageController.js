'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, list } = require('../utils/responseHandler');
const svc = require('../services/messageService');

const skipOf = ({ page, limit }) => (page - 1) * limit;
const paged = (res, { rows, total }, q) => list(res, rows, { page: q.page, limit: q.limit, total });

module.exports = {
  conversations: asyncHandler(async (req, res) => paged(res, await svc.conversations(req.user, { skip: skipOf(req.query), limit: req.query.limit }), req.query)),
  list: asyncHandler(async (req, res) => paged(res, await svc.list(req.user, req.params.taskId, req.query.with, { skip: skipOf(req.query), limit: req.query.limit }), req.query)),
  send: asyncHandler(async (req, res) => created(res, await svc.send(req.user, req.params.taskId, req.body))),
  read: asyncHandler(async (req, res) => ok(res, await svc.markRead(req.user, req.body.taskId, req.body.with))),
};
