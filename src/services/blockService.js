'use strict';
const { Block, User } = require('../models');
const ApiError = require('../utils/ApiError');

/** Ids of users blocked by, or blocking, the given user (FR-CMP-02: blocks hide both ways). */
async function blockedEitherWay(userId) {
  const rows = await Block.find({ $or: [{ blocker: userId }, { blocked: userId }] }).select('blocker blocked').lean();
  return [...new Set(rows.map((r) => String(String(r.blocker) === String(userId) ? r.blocked : r.blocker)))];
}

const isBlocked = async (a, b) => !!(await Block.exists({ $or: [{ blocker: a, blocked: b }, { blocker: b, blocked: a }] }));

async function block(blockerId, targetId) {
  if (String(blockerId) === String(targetId)) throw ApiError.badRequest('INVALID_TARGET', 'You cannot block yourself');
  const target = await User.findById(targetId).select('role status').lean();
  if (!target || target.status === 'deleted') throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  if (target.role === 'admin') throw ApiError.forbidden('CANNOT_BLOCK_ADMIN', 'Administrators cannot be blocked');
  await Block.updateOne({ blocker: blockerId, blocked: targetId }, { $setOnInsert: { blocker: blockerId, blocked: targetId } }, { upsert: true }); // idempotent
  return { blocked: true };
}

async function unblock(blockerId, targetId) {
  await Block.deleteOne({ blocker: blockerId, blocked: targetId });
  return { blocked: false };
}

async function listBlocked(userId, { skip, limit }) {
  const [rows, total] = await Promise.all([
    Block.find({ blocker: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('blocked', 'name role avatarPath').lean(),
    Block.countDocuments({ blocker: userId }),
  ]);
  return { rows, total };
}

module.exports = { blockedEitherWay, isBlocked, block, unblock, listBlocked };
