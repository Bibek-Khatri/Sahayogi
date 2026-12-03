'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/responseHandler');
const svc = require('../services/helperService');

module.exports = {
  getMine: asyncHandler(async (req, res) => ok(res, await svc.getMine(req.user.id))),
  updateMine: asyncHandler(async (req, res) => ok(res, await svc.updateMine(req.user.id, req.body))),
  getPublic: asyncHandler(async (req, res) => ok(res, await svc.getPublic(req.user, req.params.id))),
};
