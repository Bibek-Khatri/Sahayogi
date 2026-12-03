'use strict';
const { Review, Booking, HelperProfile, User } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');

const REVIEWABLE = ['completed', 'confirmed'];

async function recomputeRating(helperId) {
  const [agg] = await Review.aggregate([
    { $match: { helper: helperId, direction: 'customer_to_helper' } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  const ratingAverage = agg ? Math.round(agg.avg * 100) / 100 : 0;
  const ratingCount = agg ? agg.count : 0;
  await HelperProfile.updateOne({ user: helperId }, { ratingAverage, ratingCount });
  return { ratingAverage, ratingCount };
}

async function create(booking, direction, { rating, comment }) {
  if (!REVIEWABLE.includes(booking.status)) throw ApiError.conflict('NOT_REVIEWABLE', 'You can rate only after the task is completed');
  if (await Review.exists({ booking: booking._id, direction })) throw ApiError.conflict('REVIEW_EXISTS', 'You already rated this booking');
  try {
    return await Review.create({ booking: booking._id, customer: booking.customer, helper: booking.helper, direction, rating, comment });
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('REVIEW_EXISTS', 'You already rated this booking');
    throw err;
  }
}

/** FR-REV-01/02: only the booking's customer, one review per booking; the helper's average is recomputed. */
async function reviewHelper(customer, bookingId, body) {
  const b = await Booking.findOne({ _id: bookingId, customer: customer.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  const r = await create(b, 'customer_to_helper', body);
  const helperRating = await recomputeRating(b.helper);
  return { review: serializers.review(r), helperRating };
}

/** FR-REV-03: private rating, stored with direction helper_to_customer; only admins can read it. */
async function rateCustomer(helper, bookingId, body) {
  const b = await Booking.findOne({ _id: bookingId, helper: helper.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  const r = await create(b, 'helper_to_customer', body);
  return { id: String(r._id), booking: bookingId, rating: r.rating, private: true };
}

async function listForHelper(helperId, { skip, limit }) {
  const helper = await User.findById(helperId).select('role status').lean();
  if (!helper || helper.role !== 'helper' || helper.status !== 'active') throw ApiError.notFound('HELPER_NOT_FOUND', 'Helper not found');
  const filter = { helper: helperId, direction: 'customer_to_helper' };
  const [rows, total] = await Promise.all([
    Review.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('customer', 'name').lean(),
    Review.countDocuments(filter),
  ]);
  return { rows: rows.map((r) => serializers.review(r, { reviewerName: serializers.shortName(r.customer && r.customer.name) })), total };
}

module.exports = { reviewHelper, rateCustomer, listForHelper, recomputeRating };
