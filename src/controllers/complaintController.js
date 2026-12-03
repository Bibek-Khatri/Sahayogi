'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { created, list } = require('../utils/responseHandler');
const svc = require('../services/complaintService');

module.exports = {
  create: asyncHandler(async (req, res) => created(res, await svc.create(req.user, req.body))),
  mine: asyncHandler(async (req, res) => {
    const { page, limit, status } = req.query;
    const { rows, total } = await svc.listMine(req.user, { status, skip: (page - 1) * limit, limit });
    return list(res, rows, { page, limit, total });
  }),
};
