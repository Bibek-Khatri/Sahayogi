'use strict';
const mongoose = require('mongoose');
const { Payment, Booking, Task, User } = require('../models');
const ApiError = require('../utils/ApiError');
const { splitPayment } = require('../utils/money');
const { nepalDateKey, nepalDayRange, MS_DAY } = require('../utils/dates');
const notifications = require('./notificationService');

/** BR-02/03/04: snapshot of price, rate, commission and payout. Nothing is charged in the app. */
async function createForBooking(booking, rate) {
  const _id = new mongoose.Types.ObjectId();
  const { commissionAmount, helperPayout } = splitPayment(booking.agreedPrice, rate);
  return Payment.create({
    _id,
    booking: booking._id,
    customer: booking.customer,
    helper: booking.helper,
    agreedPrice: booking.agreedPrice,
    commissionRate: rate,
    commissionAmount,
    helperPayout,
    receiptNumber: `SHY-${nepalDateKey(new Date()).replace(/-/g, '')}-${String(_id).slice(-4).toUpperCase()}`,
  });
}

/** FR-PAY-02: the customer chooses cash or mobile wallet (eSewa/Khalti are labels only). */
async function setMethod(customer, bookingId, { method, walletProvider }) {
  const b = await Booking.findOne({ _id: bookingId, customer: customer.id }).select('status').lean();
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status === 'cancelled') throw ApiError.conflict('BOOKING_CANCELLED', 'This booking was cancelled');
  const update = method === 'cash' ? { $set: { method }, $unset: { walletProvider: 1 } } : { $set: { method, walletProvider } };
  const p = await Payment.findOneAndUpdate({ booking: bookingId, status: 'pending' }, update, { new: true }).lean();
  if (!p) throw ApiError.conflict('INVALID_STATE', 'The payment method can only be changed while the payment is pending');
  return p;
}

const RECEIVABLE = ['checked_in', 'in_progress', 'completed', 'confirmed'];

/** FR-PAY-03: the helper confirms receipt; idempotent. Allowed from check-in onwards, never on a cancelled booking. */
async function markReceived(helper, bookingId) {
  const b = await Booking.findOne({ _id: bookingId, helper: helper.id }).lean();
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  const existing = await Payment.findOne({ booking: bookingId }).lean();
  if (existing.status === 'paid') return existing;
  if (b.status === 'cancelled') throw ApiError.conflict('BOOKING_CANCELLED', 'This booking was cancelled');
  if (!RECEIVABLE.includes(b.status)) throw ApiError.conflict('TOO_EARLY', 'Payment can be marked received once you have checked in');
  const p = await Payment.findOneAndUpdate({ booking: bookingId, status: 'pending' }, { status: 'paid', paidAt: new Date() }, { new: true }).lean();
  if (!p) return Payment.findOne({ booking: bookingId }).lean();
  await notifications.notify(b.customer, 'payment_received', 'Payment recorded', `${helper.name} confirmed receiving NPR ${p.agreedPrice}.`, { bookingId, taskId: String(b.task) });
  return p;
}

/** FR-PAY-05: JSON receipt for paid or confirmed bookings (no contact details). */
async function receipt(viewer, bookingId) {
  const b = await Booking.findById(bookingId).lean();
  const party = b && (viewer.role === 'admin' || [String(b.customer), String(b.helper)].includes(viewer.id));
  if (!party) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  const p = await Payment.findOne({ booking: bookingId }).lean();
  if (p.status !== 'paid' && b.status !== 'confirmed') throw ApiError.conflict('RECEIPT_NOT_AVAILABLE', 'A receipt is available once the booking is paid or confirmed');
  const [task, customer, helper] = await Promise.all([Task.findById(b.task).lean(), User.findById(b.customer).select('name').lean(), User.findById(b.helper).select('name').lean()]);
  return {
    receiptNumber: p.receiptNumber, issuedAt: p.paidAt || b.confirmedAt || p.createdAt, currency: 'NPR',
    booking: { id: String(b._id), status: b.status },
    service: { title: task.title, category: task.category, area: task.area, scheduledAt: task.scheduledAt },
    customer: { name: customer.name }, helper: { name: helper.name },
    agreedPrice: p.agreedPrice, commissionRate: p.commissionRate, commissionAmount: p.commissionAmount, helperPayout: p.helperPayout,
    method: p.method, walletProvider: p.walletProvider || null, paymentStatus: p.status, paidAt: p.paidAt || null,
  };
}

/** FR-PAY-04: spending (customer) or earnings (helper) in NPR with monthly totals and a 7-day series. */
async function history(user, { skip, limit }) {
  const side = user.role === 'helper' ? 'helper' : 'customer';
  const amount = side === 'helper' ? '$helperPayout' : '$agreedPrice';
  const uid = new mongoose.Types.ObjectId(user.id);
  const now = new Date();
  const monthKey = nepalDateKey(now).slice(0, 7);
  const sevenStart = nepalDayRange(nepalDateKey(new Date(now.getTime() - 6 * MS_DAY))).start;
  const tz = 'Asia/Kathmandu';
  const paid = { [side]: uid, status: 'paid' };

  const [monthly, last7, pending, listFilter] = await Promise.all([
    Payment.aggregate([{ $match: paid }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$paidAt', timezone: tz } }, total: { $sum: amount }, commission: { $sum: '$commissionAmount' }, count: { $sum: 1 } } }, { $sort: { _id: -1 } }, { $limit: 12 }]),
    Payment.aggregate([{ $match: { ...paid, paidAt: { $gte: sevenStart } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$paidAt', timezone: tz } }, total: { $sum: amount } } }]),
    Payment.aggregate([{ $match: { [side]: uid, status: 'pending' } }, { $group: { _id: null, total: { $sum: amount }, count: { $sum: 1 } } }]),
    { [side]: uid, status: { $ne: 'void' } },
  ]);
  const allTime = await Payment.aggregate([{ $match: paid }, { $group: { _id: null, total: { $sum: amount }, count: { $sum: 1 } } }]);
  const [rows, total] = await Promise.all([Payment.find(listFilter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Payment.countDocuments(listFilter)]);
  const bookings = await Booking.find({ _id: { $in: rows.map((p) => p.booking) } }).select('task').lean();
  const tasks = new Map((await Task.find({ _id: { $in: bookings.map((b) => b.task) } }).select('title category').lean()).map((t) => [String(t._id), t]));
  const taskByBooking = new Map(bookings.map((b) => [String(b._id), tasks.get(String(b.task))]));
  const others = new Map((await User.find({ _id: { $in: rows.map((p) => p[side === 'helper' ? 'customer' : 'helper']) } }).select('name').lean()).map((u) => [String(u._id), u.name]));

  const byDay = new Map(last7.map((d) => [d._id, d.total]));
  const series = Array.from({ length: 7 }, (_, i) => {
    const date = nepalDateKey(new Date(now.getTime() - (6 - i) * MS_DAY));
    return { date, total: byDay.get(date) || 0 };
  });
  const thisMonth = monthly.find((m) => m._id === monthKey);
  return {
    total,
    data: {
      currency: 'NPR',
      role: side,
      totals: { allTime: allTime[0] ? allTime[0].total : 0, paidCount: allTime[0] ? allTime[0].count : 0, thisMonth: thisMonth ? thisMonth.total : 0, pending: pending[0] ? pending[0].total : 0 },
      monthly: monthly.map((m) => ({ month: m._id, total: m.total, count: m.count, ...(side === 'helper' ? { commission: m.commission } : {}) })),
      last7Days: series,
      items: rows.map((p) => ({
        id: String(p._id), bookingId: String(p.booking), receiptNumber: p.receiptNumber, status: p.status, method: p.method,
        agreedPrice: p.agreedPrice, commissionAmount: p.commissionAmount, helperPayout: p.helperPayout, amount: side === 'helper' ? p.helperPayout : p.agreedPrice,
        paidAt: p.paidAt || null, createdAt: p.createdAt,
        task: taskByBooking.get(String(p.booking)) ? { id: String(taskByBooking.get(String(p.booking))._id), title: taskByBooking.get(String(p.booking)).title, category: taskByBooking.get(String(p.booking)).category } : null,
        counterparty: { id: String(p[side === 'helper' ? 'customer' : 'helper']), name: others.get(String(p[side === 'helper' ? 'customer' : 'helper'])) },
      })),
    },
  };
}

module.exports = { createForBooking, setMethod, markReceived, receipt, history };
