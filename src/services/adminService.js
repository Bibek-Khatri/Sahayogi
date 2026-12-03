'use strict';
const { User, HelperProfile, Task, Proposal, Booking, Payment, Complaint, VerificationItem, Review } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const { addDays } = require('../utils/dates');
const privacy = require('./privacyService');
const bookingService = require('./bookingService');
const notifications = require('./notificationService');
const settings = require('./settingsService');

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const page = (q) => ({ skip: (q.page - 1) * q.limit, limit: q.limit });
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

/** FR-ADM: counts for the dashboard. */
async function dashboard() {
  const weekAgo = addDays(new Date(), -7);
  const [customers, helpers, admins, suspended, openTasks, pendingVerifications, openComplaints, bookingsThisWeek, commission] = await Promise.all([
    User.countDocuments({ role: 'customer', status: { $ne: 'deleted' } }),
    User.countDocuments({ role: 'helper', status: { $ne: 'deleted' } }),
    User.countDocuments({ role: 'admin' }),
    User.countDocuments({ status: 'suspended' }),
    Task.countDocuments({ status: 'open' }),
    VerificationItem.countDocuments({ status: 'pending' }),
    Complaint.countDocuments({ status: { $in: ['open', 'in_review'] } }),
    Booking.countDocuments({ createdAt: { $gte: weekAgo } }),
    Payment.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, total: { $sum: '$commissionAmount' }, count: { $sum: 1 } } }]),
  ]);
  return {
    users: { total: customers + helpers + admins, customers, helpers, admins, suspended },
    helpers, openTasks, pendingVerifications, openComplaints, bookingsThisWeek,
    commissionTotal: commission[0] ? commission[0].total : 0,
    paidPayments: commission[0] ? commission[0].count : 0,
    currency: 'NPR',
  };
}

async function listUsers(q) {
  const filter = clean({ role: q.role, status: q.status });
  if (q.q) filter.$or = [{ name: new RegExp(escapeRe(q.q), 'i') }, { phone: new RegExp(escapeRe(q.q.replace(/\s/g, ''))) }];
  const { skip, limit } = page(q);
  const [rows, total] = await Promise.all([User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), User.countDocuments(filter)]);
  const profiles = new Map((await HelperProfile.find({ user: { $in: rows.map((u) => u._id) } }).lean()).map((p) => [String(p.user), p]));
  const ctx = { viewerId: 'admin', isAdmin: true, canSeeContact: () => true, canSeeTaskAddress: () => true };
  return { total, rows: rows.map((u) => ({ ...serializers.user(u, ctx), ...(profiles.get(String(u._id)) ? { helperProfile: serializers.helperProfile(profiles.get(String(u._id))) } : {}) })) };
}

async function getUser(id) {
  const u = await User.findById(id).lean();
  if (!u) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  const ctx = { viewerId: 'admin', isAdmin: true, canSeeContact: () => true, canSeeTaskAddress: () => true };
  const [profile, verifications, bookings, complaints] = await Promise.all([
    u.role === 'helper' ? HelperProfile.findOne({ user: id }).lean() : null,
    VerificationItem.find({ user: id }).sort({ createdAt: -1 }).lean(),
    Booking.countDocuments({ $or: [{ customer: id }, { helper: id }] }),
    Complaint.countDocuments({ $or: [{ reporter: id }, { subjectUser: id }] }),
  ]);
  return { user: serializers.user(u, ctx), helperProfile: serializers.helperProfile(profile), verifications: verifications.map((v) => serializers.verification(v)), counts: { bookings, complaints } };
}

async function setSuspended(adminId, id, suspend, reason) {
  if (id === adminId) throw ApiError.badRequest('INVALID_TARGET', 'You cannot suspend yourself');
  const u = await User.findById(id);
  if (!u) throw ApiError.notFound('USER_NOT_FOUND', 'User not found');
  if (u.role === 'admin') throw ApiError.forbidden('FORBIDDEN', 'Administrator accounts cannot be suspended');
  const target = suspend ? 'suspended' : 'active';
  if (u.status === target) return getUser(id); // idempotent
  if (suspend ? u.status !== 'active' : u.status !== 'suspended') throw ApiError.conflict('INVALID_STATE', `A ${u.status} account cannot be ${suspend ? 'suspended' : 'reactivated'}`);
  u.status = target;
  u.suspendedReason = suspend ? reason : undefined;
  if (suspend) u.refreshTokenHashes = [];
  await u.save();
  return getUser(id);
}

async function listComplaints(q) {
  const filter = clean({ status: q.status, source: q.source });
  const { skip, limit } = page(q);
  const [rows, total] = await Promise.all([
    Complaint.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('reporter', 'name role').populate('subjectUser', 'name role').lean(),
    Complaint.countDocuments(filter),
  ]);
  return { rows: rows.map(serializers.complaint), total };
}

/** FR-ADM-03: set status + resolution; a disputed booking can be settled in the same call. */
async function updateComplaint(adminId, id, { status, resolution, bookingOutcome }) {
  const c = await Complaint.findById(id);
  if (!c) throw ApiError.notFound('COMPLAINT_NOT_FOUND', 'Complaint not found');
  const terminal = ['resolved', 'dismissed'];
  if (terminal.includes(c.status) && (c.status !== status || bookingOutcome)) throw ApiError.conflict('INVALID_STATE', 'This complaint is already closed');
  if (bookingOutcome) {
    if (!c.booking) throw ApiError.badRequest('NO_BOOKING', 'This complaint is not linked to a booking');
    await bookingService.settleDisputed(adminId, c.booking, bookingOutcome);
  }
  const closing = terminal.includes(status);
  const updated = await Complaint.findByIdAndUpdate(id, clean({ status, resolution, resolvedBy: closing ? adminId : undefined, resolvedAt: closing ? new Date() : undefined }), { new: true }).populate('reporter', 'name role').populate('subjectUser', 'name role').lean();
  await notifications.notify(c.reporter, 'complaint_update', 'Complaint update', closing ? `Your complaint was ${status}: ${resolution}` : 'An administrator is reviewing your complaint.', { complaintId: id, status });
  return serializers.complaint(updated);
}

async function listTasks(q) {
  const filter = clean({ status: q.status, category: q.category, customer: q.customer });
  const { skip, limit } = page(q);
  const [rows, total, ctx] = await Promise.all([Task.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('customer', 'name phone role').lean(), Task.countDocuments(filter), privacy.context({ id: 'admin', role: 'admin' })]);
  return { rows: rows.map((t) => serializers.task(t, ctx)), total };
}

async function listProposals(q) {
  const filter = clean({ status: q.status, task: q.task, helper: q.helper });
  const { skip, limit } = page(q);
  const [rows, total, ctx] = await Promise.all([Proposal.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Proposal.countDocuments(filter), privacy.context({ id: 'admin', role: 'admin' })]);
  const users = new Map((await User.find({ _id: { $in: rows.map((p) => p.helper) } }).lean()).map((u) => [String(u._id), u]));
  const profiles = new Map((await HelperProfile.find({ user: { $in: rows.map((p) => p.helper) } }).lean()).map((p) => [String(p.user), p]));
  return { rows: rows.map((p) => serializers.proposal(p, ctx, { helper: users.get(String(p.helper)), profile: profiles.get(String(p.helper)) })), total };
}

async function listBookings(q) {
  const filter = clean({ status: q.status });
  const { skip, limit } = page(q);
  const [rows, total] = await Promise.all([Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Booking.countDocuments(filter)]);
  return { rows: await bookingService.hydrate(rows, { id: 'admin', role: 'admin' }), total };
}

async function listPayments(q) {
  const filter = clean({ status: q.status, method: q.method });
  const { skip, limit } = page(q);
  const [rows, total] = await Promise.all([Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('customer', 'name').populate('helper', 'name').lean(), Payment.countDocuments(filter)]);
  return { rows: rows.map((p) => ({ ...serializers.payment(p), customer: { id: String(p.customer._id), name: p.customer.name }, helper: { id: String(p.helper._id), name: p.helper.name } })), total };
}

async function getSettingsView() {
  const s = await settings.getSettings();
  return { commissionRate: s.commissionRate, proposalLimit: s.proposalLimit, taskExpiryDays: s.taskExpiryDays, updatedAt: s.updatedAt };
}

/** FR-ADM-05: new values apply to future payments/tasks only; existing payment snapshots never change. */
async function updateSettings(patch) {
  const s = await settings.updateSettings(patch);
  return { commissionRate: s.commissionRate, proposalLimit: s.proposalLimit, taskExpiryDays: s.taskExpiryDays, updatedAt: s.updatedAt };
}

async function privateReviews(q) {
  const filter = { direction: 'helper_to_customer' };
  const { skip, limit } = page(q);
  const [rows, total] = await Promise.all([Review.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('customer', 'name').populate('helper', 'name').lean(), Review.countDocuments(filter)]);
  return { rows: rows.map((r) => ({ id: String(r._id), booking: String(r.booking), rating: r.rating, comment: r.comment, createdAt: r.createdAt, helper: { id: String(r.helper._id), name: r.helper.name }, customer: { id: String(r.customer._id), name: r.customer.name } })), total };
}

/** Recent platform events merged from several collections (newest first). */
async function activity(q) {
  const { skip, limit } = page(q);
  const take = Math.min(skip + limit, 200);
  const recent = (Model, populate) => { const query = Model.find().sort({ createdAt: -1 }).limit(take); return (populate ? query.populate(populate) : query).lean(); };
  const [users, tasks, proposals, bookings, complaints, verifications, payments, counts] = await Promise.all([
    recent(User), recent(Task), recent(Proposal), recent(Booking), recent(Complaint), recent(VerificationItem), Payment.find({ status: 'paid' }).sort({ paidAt: -1 }).limit(take).lean(),
    Promise.all([User.countDocuments(), Task.countDocuments(), Proposal.countDocuments(), Booking.countDocuments(), Complaint.countDocuments(), VerificationItem.countDocuments(), Payment.countDocuments({ status: 'paid' })]),
  ]);
  const ev = (type, at, summary, refId) => ({ type, at, summary, refId: String(refId) });
  const all = [
    ...users.map((u) => ev('user_registered', u.createdAt, `${u.role} ${u.name} registered`, u._id)),
    ...tasks.map((t) => ev('task_created', t.createdAt, `Task "${t.title}" posted (NPR ${t.budget})`, t._id)),
    ...proposals.map((p) => ev('proposal_sent', p.createdAt, `Proposal of NPR ${p.price} (${p.status})`, p._id)),
    ...bookings.map((b) => ev('booking_created', b.createdAt, `Booking for NPR ${b.agreedPrice} is ${b.status}`, b._id)),
    ...complaints.map((c) => ev('complaint_raised', c.createdAt, `Complaint (${c.source}): ${c.reason}`, c._id)),
    ...verifications.map((v) => ev('verification_submitted', v.createdAt, `${v.type} verification ${v.status}`, v._id)),
    ...payments.map((p) => ev('payment_paid', p.paidAt, `Payment of NPR ${p.agreedPrice} recorded`, p._id)),
  ].sort((a, b) => b.at - a.at);
  return { total: counts.reduce((s, n) => s + n, 0), rows: all.slice(skip, skip + limit) };
}

module.exports = {
  dashboard, listUsers, getUser, setSuspended, listComplaints, updateComplaint, listTasks, listProposals, listBookings, listPayments,
  getSettingsView, updateSettings, privateReviews, activity,
};
