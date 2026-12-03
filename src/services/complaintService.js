'use strict';
const { Complaint, Booking, User } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const notifications = require('./notificationService');

/** System-raised complaints (late cancellation, problem after completion) go to the admin queue. */
async function createSystem({ reporter, subjectUser, booking, reason, details, source }) {
  const c = await Complaint.create({ reporter, subjectUser, booking, reason, details, source });
  await notifications.notifyAdmins('complaint_update', 'New complaint', reason, { complaintId: String(c._id), bookingId: booking ? String(booking) : undefined, source });
  return c;
}

/** FR-CMP-01: report a problem or a user, optionally tied to one of the reporter's bookings. */
async function create(user, { subjectUserId, bookingId, reason, details }) {
  let subject = subjectUserId;
  if (bookingId) {
    const b = await Booking.findOne({ _id: bookingId, $or: [{ customer: user.id }, { helper: user.id }] }).select('customer helper').lean();
    if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (!subject) subject = String(b.customer) === user.id ? String(b.helper) : String(b.customer);
  }
  if (subject) {
    if (subject === user.id) throw ApiError.badRequest('INVALID_TARGET', 'You cannot report yourself');
    if (!(await User.exists({ _id: subject }))) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  }
  const c = await Complaint.create({ reporter: user.id, subjectUser: subject, booking: bookingId, reason, details, source: 'user_report' });
  await notifications.notifyAdmins('complaint_update', 'New complaint', reason, { complaintId: String(c._id), source: 'user_report' });
  return serializers.complaint(c.toObject());
}

async function listMine(user, { status, skip, limit }) {
  const filter = { reporter: user.id, ...(status ? { status } : {}) };
  const [rows, total] = await Promise.all([Complaint.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('subjectUser', 'name role').lean(), Complaint.countDocuments(filter)]);
  return { rows: rows.map(serializers.complaint), total };
}

module.exports = { createSystem, create, listMine };
