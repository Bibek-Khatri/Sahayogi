'use strict';
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, list } = require('../utils/responseHandler');
const { streamStored } = require('../utils/files');
const serializers = require('../utils/serializers');
const users = require('../services/userService');
const blocks = require('../services/blockService');

module.exports = {
  getMe: asyncHandler(async (req, res) => ok(res, await users.getMe(req.user.id))),
  updateMe: asyncHandler(async (req, res) => ok(res, await users.updateMe(req.user.id, req.body))),
  setAvatar: asyncHandler(async (req, res) => {
    if (!req.uploaded.length) throw ApiError.badRequest('FILE_REQUIRED', 'Attach an image in the "avatar" field');
    return ok(res, await users.setAvatar(req.user.id, req.uploaded[0]));
  }),
  avatar: asyncHandler(async (req, res) => {
    const rel = await users.avatarPathOf(req.params.id);
    if (!rel || !streamStored(res, rel, { cache: 'private, max-age=300' })) throw ApiError.notFound('NOT_FOUND', 'No avatar');
  }),
  deleteMe: asyncHandler(async (req, res) => ok(res, await users.deleteMe(req.user.id, req.body))),
  publicProfile: asyncHandler(async (req, res) => ok(res, await users.publicProfile(req.user, req.params.id))),
  block: asyncHandler(async (req, res) => ok(res, await blocks.block(req.user.id, req.params.id))),
  unblock: asyncHandler(async (req, res) => ok(res, await blocks.unblock(req.user.id, req.params.id))),
  listBlocked: asyncHandler(async (req, res) => {
    const { page, limit } = req.query;
    const { rows, total } = await blocks.listBlocked(req.user.id, { skip: (page - 1) * limit, limit });
    return list(res, rows.map((r) => ({ id: String(r._id), user: serializers.user(r.blocked, { viewerId: req.user.id, isAdmin: false, canSeeContact: () => false }), createdAt: r.createdAt })), { page, limit, total });
  }),
};
