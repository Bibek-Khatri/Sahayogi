'use strict';
const { User, HelperProfile, Review } = require('../models');
const { DISCLAIMER } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const privacy = require('./privacyService');
const blockService = require('./blockService');

async function getMine(userId) {
  return serializers.helperProfile(await HelperProfile.findOne({ user: userId }).lean());
}

/** Skills, areas, bio, availability only. Badges/rating/completedTasks are never writable here. */
async function updateMine(userId, patch) {
  const set = {};
  ['skills', 'serviceAreas', 'bio'].forEach((k) => { if (patch[k] !== undefined) set[k] = patch[k]; });
  if (patch.availability) {
    if (patch.availability.isAvailable !== undefined) set['availability.isAvailable'] = patch.availability.isAvailable;
    if (patch.availability.slots !== undefined) set['availability.slots'] = patch.availability.slots;
  }
  const p = await HelperProfile.findOneAndUpdate({ user: userId }, { $set: set }, { new: true, runValidators: true }).lean();
  return serializers.helperProfile(p);
}

/** FR-REV-02 / FR-VER-05: public profile with separate badges, rating, completed tasks and the disclaimer. */
async function getPublic(viewer, id) {
  const [user, profile] = await Promise.all([User.findById(id).lean(), HelperProfile.findOne({ user: id }).lean()]);
  if (!user || !profile || user.role !== 'helper' || user.status !== 'active') throw ApiError.notFound('HELPER_NOT_FOUND', 'Helper not found');
  if (viewer.role !== 'admin' && viewer.id !== id && (await blockService.isBlocked(viewer.id, id))) throw ApiError.notFound('HELPER_NOT_FOUND', 'Helper not found');
  const ctx = await privacy.context(viewer);
  const recent = await Review.find({ helper: id, direction: 'customer_to_helper' }).sort({ createdAt: -1 }).limit(5).populate('customer', 'name').lean();
  return {
    ...serializers.helperSummary(user, profile, ctx),
    bio: profile.bio || '',
    isAvailable: profile.availability ? profile.availability.isAvailable : true,
    disclaimer: DISCLAIMER,
    reviews: recent.map((r) => ({ id: String(r._id), rating: r.rating, comment: r.comment, createdAt: r.createdAt, reviewer: serializers.shortName(r.customer && r.customer.name) })),
  };
}

module.exports = { getMine, updateMine, getPublic };
