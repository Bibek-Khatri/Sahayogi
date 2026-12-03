'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, list } = require('../utils/responseHandler');
const svc = require('../services/proposalService');

module.exports = {
  mine: asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const { rows, total } = await svc.listMine(req.user, { ...req.query, skip: (page - 1) * limit });
    return list(res, rows, { page, limit, total });
  }),
  update: asyncHandler(async (req, res) => ok(res, await svc.update(req.user, req.params.id, req.body))),
  withdraw: asyncHandler(async (req, res) => ok(res, await svc.withdraw(req.user, req.params.id))),
  shortlist: asyncHandler(async (req, res) => ok(res, await svc.shortlist(req.user, req.params.id))),
  decline: asyncHandler(async (req, res) => ok(res, await svc.decline(req.user, req.params.id))),
  accept: asyncHandler(async (req, res) => ok(res, await svc.accept(req.user, req.params.id))),
};
