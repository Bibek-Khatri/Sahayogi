'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, created, list } = require('../utils/responseHandler');
const svc = require('../services/verificationService');

module.exports = {
  submit: asyncHandler(async (req, res) => created(res, await svc.submit(req.user, req.body, req.uploaded || []))),
  listMine: asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const { rows, total } = await svc.listMine(req.user.id, { skip: (page - 1) * limit, limit });
    return list(res, rows, { page, limit, total });
  }),
  remove: asyncHandler(async (req, res) => ok(res, await svc.removeMine(req.user.id, req.params.id))),
  file: asyncHandler(async (req, res) => svc.streamFile(req.user, req.params.itemId, req.params.fileIndex, res)),
  adminList: asyncHandler(async (req, res) => {
    const { page, limit, status, type } = req.query;
    const { rows, total } = await svc.adminList({ status, type, skip: (page - 1) * limit, limit });
    return list(res, rows, { page, limit, total });
  }),
  adminGet: asyncHandler(async (req, res) => ok(res, await svc.adminGet(req.params.id))),
  approve: asyncHandler(async (req, res) => ok(res, await svc.review(req.user.id, req.params.id, 'approve'))),
  reject: asyncHandler(async (req, res) => ok(res, await svc.review(req.user.id, req.params.id, 'reject', req.body.reason))),
};
