'use strict';
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { User, HelperProfile, Booking, Task, Proposal, VerificationItem } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const { removeFiles, resolveStored } = require('../utils/files');
const { sha256 } = require('../utils/crypto');
const privacy = require('./privacyService');
const blockService = require('./blockService');

const ACTIVE_BOOKING = ['accepted', 'on_the_way', 'checked_in', 'in_progress', 'completed', 'disputed'];

async function getMe(userId) {
  const u = await User.findById(userId).lean();
  const profile = u.role === 'helper' ? await HelperProfile.findOne({ user: userId }).lean() : null;
  return { user: serializers.user(u, serializers.selfCtx(userId)), ...(profile ? { helperProfile: serializers.helperProfile(profile) } : {}) };
}

/** Only harmless fields can be changed here; role, status, phone, DOB are never client-editable. */
async function updateMe(userId, patch) {
  if (patch.email) {
    patch = { ...patch, email: patch.email.toLowerCase() };
    if (await User.exists({ email: patch.email, _id: { $ne: userId }, status: { $nin: ['pending_otp', 'deleted'] } })) {
      throw ApiError.conflict('EMAIL_TAKEN', 'This email address is already registered');
    }
  }
  const u = await User.findByIdAndUpdate(userId, { $set: patch }, { new: true, runValidators: true }).lean();
  return serializers.user(u, serializers.selfCtx(userId));
}

async function setAvatar(userId, file) {
  const prev = await User.findById(userId).select('avatarPath').lean();
  const rel = `avatars/${file.filename}`;
  const u = await User.findByIdAndUpdate(userId, { avatarPath: rel }, { new: true }).lean();
  if (prev && prev.avatarPath) removeFiles([resolveStored(prev.avatarPath)]);
  return serializers.user(u, serializers.selfCtx(userId));
}

async function avatarPathOf(id) {
  const u = await User.findById(id).select('avatarPath status').lean();
  return u && u.status !== 'deleted' ? u.avatarPath : null;
}

/** GET /users/:id/public - limited profile; phone appears only when a booking links the two users. */
async function publicProfile(viewer, id) {
  const u = await User.findById(id).lean();
  if (!u || u.status === 'deleted' || u.status === 'pending_otp' || (u.role === 'admin' && viewer.role !== 'admin')) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  if (viewer.id !== id && viewer.role !== 'admin' && (await blockService.isBlocked(viewer.id, id))) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  const ctx = await privacy.context(viewer);
  const profile = u.role === 'helper' ? await HelperProfile.findOne({ user: id }).lean() : null;
  return u.role === 'helper' ? serializers.helperSummary(u, profile, ctx) : serializers.user(u, ctx);
}

/** NFR-PRI-03: anonymise the account, revoke tokens, keep financial records. */
async function deleteMe(userId, { password }) {
  const u = await User.findById(userId);
  if (!(await bcrypt.compare(password, u.passwordHash))) throw ApiError.badRequest('WRONG_PASSWORD', 'Password is incorrect');
  if (u.role === 'admin') throw ApiError.forbidden('FORBIDDEN', 'Administrator accounts cannot be deleted here');
  if (await Booking.exists({ status: { $in: ACTIVE_BOOKING }, $or: [{ customer: userId }, { helper: userId }] })) {
    throw ApiError.conflict('ACTIVE_BOOKINGS', 'Finish or cancel your active bookings before deleting your account');
  }
  const openTasks = await Task.find({ customer: userId, status: 'open' }).select('_id').lean();
  await Task.updateMany({ _id: { $in: openTasks.map((t) => t._id) } }, { status: 'cancelled' });
  await Proposal.updateMany({ task: { $in: openTasks.map((t) => t._id) }, status: { $in: ['sent', 'shortlisted'] } }, { status: 'declined' });
  const mine = await Proposal.find({ helper: userId, status: { $in: ['sent', 'shortlisted'] } }).select('task').lean();
  if (mine.length) {
    await Proposal.updateMany({ _id: { $in: mine.map((p) => p._id) } }, { status: 'withdrawn' });
    await Task.bulkWrite(mine.map((p) => ({ updateOne: { filter: { _id: p.task, proposalCount: { $gt: 0 } }, update: { $inc: { proposalCount: -1 } } } })));
  }
  const items = await VerificationItem.find({ user: userId }).lean();
  removeFiles(items.flatMap((i) => i.files.map((f) => resolveStored(f.path))).filter(Boolean));
  await VerificationItem.deleteMany({ user: userId });
  if (u.avatarPath) removeFiles([resolveStored(u.avatarPath)]);
  await HelperProfile.updateOne({ user: userId }, { 'availability.isAvailable': false, skills: [], serviceAreas: [], bio: '' });
  await User.updateOne({ _id: userId }, {
    $set: {
      name: 'Deleted user', phone: `deleted:${sha256(u.phone).slice(0, 24)}`, passwordHash: crypto.randomBytes(24).toString('hex'),
      status: 'deleted', deletionRequestedAt: new Date(), refreshTokenHashes: [],
    },
    $unset: { email: 1, address: 1, area: 1, dateOfBirth: 1, avatarPath: 1, pushToken: 1 },
  });
  return { deleted: true };
}

module.exports = { getMe, updateMe, setAvatar, avatarPathOf, publicProfile, deleteMe };
