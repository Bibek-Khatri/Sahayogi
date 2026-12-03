'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, list } = require('../utils/responseHandler');
const tasks = require('../services/taskService');
const proposals = require('../services/proposalService');

const paged = (res, { rows, total }, { page, limit }) => list(res, rows, { page, limit, total });
const skipOf = ({ page, limit }) => (page - 1) * limit;

module.exports = {
  create: asyncHandler(async (req, res) => created(res, await tasks.create(req.user, req.body))),
  mine: asyncHandler(async (req, res) => paged(res, await tasks.listMine(req.user, { ...req.query, skip: skipOf(req.query) }), req.query)),
  feed: asyncHandler(async (req, res) => paged(res, await tasks.feed(req.user, { ...req.query, skip: skipOf(req.query) }), req.query)),
  get: asyncHandler(async (req, res) => ok(res, await tasks.get(req.user, req.params.id))),
  update: asyncHandler(async (req, res) => ok(res, await tasks.update(req.user, req.params.id, req.body))),
  cancel: asyncHandler(async (req, res) => ok(res, await tasks.cancel(req.user, req.params.id))),
  invite: asyncHandler(async (req, res) => ok(res, await tasks.invite(req.user, req.params.id, req.params.helperId))),
  propose: asyncHandler(async (req, res) => created(res, await proposals.create(req.user, req.params.id, req.body))),
  proposals: asyncHandler(async (req, res) => paged(res, await proposals.listForTask(req.user, req.params.id, { ...req.query, skip: skipOf(req.query) }), req.query)),
};
