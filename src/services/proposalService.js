'use strict';
const { Task, Proposal, Booking, User, HelperProfile } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const { missingBadges } = require('../utils/badges');
const privacy = require('./privacyService');
const blockService = require('./blockService');
const bookingService = require('./bookingService');
const notifications = require('./notificationService');
const socket = require('./socketService');
const { getSettings } = require('./settingsService');

const ACTIVE = ['sent', 'shortlisted'];
const releaseSlot = (taskId) => Task.updateOne({ _id: taskId, proposalCount: { $gt: 0 } }, { $inc: { proposalCount: -1 } });

/** FR-PRO-02/03, BR-05/06. Every rule is enforced here, not in the client. */
async function create(helper, taskId, body) {
  const task = await Task.findById(taskId).lean();
  if (!task) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  if (String(task.customer) === helper.id) throw ApiError.forbidden('OWN_TASK', 'You cannot send a proposal on your own task');
  if (await blockService.isBlocked(helper.id, String(task.customer))) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  const profile = await HelperProfile.findOne({ user: helper.id }).lean();
  if (!profile || !profile.skills.includes(task.category) || !profile.serviceAreas.includes(task.area)) {
    throw ApiError.forbidden('TASK_NOT_MATCHING', 'This task does not match your skills and service area');
  }
  const missing = missingBadges(profile.badges, task.category);
  if (missing.length) throw ApiError.forbidden('BADGES_REQUIRED', 'You need more approved badges for this category', { missingBadges: missing });
  const previous = await Proposal.findOne({ task: taskId, helper: helper.id }).lean();
  if (previous && previous.status !== 'withdrawn') throw ApiError.conflict('DUPLICATE_PROPOSAL', 'You already sent a proposal on this task');

  const settings = await getSettings();
  const now = new Date();
  const slot = await Task.findOneAndUpdate(
    { _id: taskId, status: 'open', scheduledAt: { $gt: now }, expiresAt: { $gt: now }, proposalCount: { $lt: settings.proposalLimit } },
    { $inc: { proposalCount: 1 } }, { new: true },
  );
  if (!slot) {
    const fresh = await Task.findById(taskId).lean();
    if (fresh.status === 'open' && fresh.scheduledAt > now && fresh.proposalCount >= settings.proposalLimit) {
      throw ApiError.conflict('PROPOSAL_LIMIT_REACHED', 'This task is not accepting more proposals');
    }
    throw ApiError.conflict('TASK_CLOSED', 'This task is closed to new proposals');
  }
  let p;
  try {
    const fields = { price: body.price, message: body.message, confirmedTime: body.confirmedTime, availabilityNote: body.availabilityNote };
    if (previous) {
      // Re-sending after a withdrawal reactivates the same proposal with the new offer.
      p = await Proposal.findOneAndUpdate({ _id: previous._id, status: 'withdrawn' }, { $set: { ...fields, status: 'sent' } }, { new: true });
      if (!p) throw Object.assign(new Error('duplicate'), { code: 11000 });
    } else {
      p = await Proposal.create({ task: taskId, helper: helper.id, ...fields });
    }
  } catch (err) {
    await releaseSlot(taskId);
    if (err.code === 11000) throw ApiError.conflict('DUPLICATE_PROPOSAL', 'You already sent a proposal on this task');
    throw err;
  }
  await notifications.notify(task.customer, 'proposal_received', 'New proposal', `${helper.name} offered NPR ${p.price} for "${task.title}"`, { taskId, proposalId: String(p._id) });
  socket.emitToUser(task.customer, 'proposal:new', { proposalId: String(p._id), taskId });
  return serializers.proposal(p.toObject(), await privacy.context(helper));
}

/** FR-PRO-06/07: all proposals of a task with helper cards; sort by price, rating or completed tasks. */
async function listForTask(viewer, taskId, { sort, status, skip, limit }) {
  const task = await Task.findById(taskId).lean();
  if (!task || (viewer.role !== 'admin' && String(task.customer) !== viewer.id)) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  const blocked = viewer.role === 'admin' ? [] : await blockService.blockedEitherWay(viewer.id);
  const filter = { task: taskId, helper: { $nin: blocked }, status: status || { $ne: 'withdrawn' } };
  const proposals = await Proposal.find(filter).lean();
  const [users, profiles, ctx] = await Promise.all([
    User.find({ _id: { $in: proposals.map((p) => p.helper) } }).lean(),
    HelperProfile.find({ user: { $in: proposals.map((p) => p.helper) } }).lean(),
    privacy.context(viewer),
  ]);
  const U = new Map(users.map((u) => [String(u._id), u])); const P = new Map(profiles.map((p) => [String(p.user), p]));
  const rating = (p) => (P.get(String(p.helper)) || {}).ratingAverage || 0;
  const count = (p) => (P.get(String(p.helper)) || {}).ratingCount || 0;
  const done = (p) => (P.get(String(p.helper)) || {}).completedTasks || 0;
  const sorters = {
    newest: (a, b) => b.createdAt - a.createdAt,
    price: (a, b) => a.price - b.price || b.createdAt - a.createdAt,
    rating: (a, b) => rating(b) - rating(a) || count(b) - count(a),
    completed: (a, b) => done(b) - done(a) || rating(b) - rating(a),
  };
  proposals.sort(sorters[sort]);
  const page = proposals.slice(skip, skip + limit);
  return { total: proposals.length, rows: page.map((p) => serializers.proposal(p, ctx, { helper: U.get(String(p.helper)), profile: P.get(String(p.helper)) })) };
}

/** FR-PRO-11: the helper's own proposals with their status and a task summary. */
async function listMine(helper, { status, skip, limit }) {
  const filter = { helper: helper.id, ...(status ? { status } : {}) };
  const [rows, total, ctx] = await Promise.all([
    Proposal.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Proposal.countDocuments(filter),
    privacy.context(helper),
  ]);
  const tasks = new Map((await Task.find({ _id: { $in: rows.map((p) => p.task) } }).lean()).map((t) => [String(t._id), t]));
  return { total, rows: rows.map((p) => serializers.proposal(p, ctx, { taskDoc: tasks.get(String(p.task)) })) };
}

/** FR-PRO-04: edit only while sent/shortlisted and the task is still open. */
async function update(helper, id, patch) {
  const p = await Proposal.findOne({ _id: id, helper: helper.id }).lean();
  if (!p) throw ApiError.notFound('PROPOSAL_NOT_FOUND', 'Proposal not found');
  const task = await Task.findOne({ _id: p.task, status: 'open' }).lean();
  const updated = task ? await Proposal.findOneAndUpdate({ _id: id, helper: helper.id, status: { $in: ACTIVE } }, { $set: patch }, { new: true }).lean() : null;
  if (!updated) throw ApiError.conflict('INVALID_STATE', 'This proposal can no longer be edited');
  await notifications.notify(task.customer, 'proposal_received', 'Proposal updated', `${helper.name} updated their offer for "${task.title}" to NPR ${updated.price}`, { taskId: String(task._id), proposalId: id, updated: true });
  socket.emitToUser(task.customer, 'proposal:new', { proposalId: id, taskId: String(task._id), updated: true });
  return serializers.proposal(updated, await privacy.context(helper));
}

async function withdraw(helper, id) {
  const p = await Proposal.findOne({ _id: id, helper: helper.id }).lean();
  if (!p) throw ApiError.notFound('PROPOSAL_NOT_FOUND', 'Proposal not found');
  const ctx = await privacy.context(helper);
  if (p.status === 'withdrawn') return serializers.proposal(p, ctx); // idempotent
  const updated = await Proposal.findOneAndUpdate({ _id: id, status: { $in: ACTIVE } }, { status: 'withdrawn' }, { new: true }).lean();
  if (!updated) throw ApiError.conflict('INVALID_STATE', 'This proposal can no longer be withdrawn');
  await releaseSlot(p.task);
  return serializers.proposal(updated, ctx);
}

async function ownedByCustomer(customer, id) {
  const p = await Proposal.findById(id).lean();
  const task = p && await Task.findOne({ _id: p.task, customer: customer.id }).lean();
  if (!task) throw ApiError.notFound('PROPOSAL_NOT_FOUND', 'Proposal not found');
  return { p, task };
}

/** FR-PRO-09 */
async function shortlist(customer, id) {
  const { p } = await ownedByCustomer(customer, id);
  const ctx = await privacy.context(customer);
  if (p.status === 'shortlisted') return serializers.proposal(p, ctx);
  const updated = await Proposal.findOneAndUpdate({ _id: id, status: 'sent' }, { status: 'shortlisted' }, { new: true }).lean();
  if (!updated) throw ApiError.conflict('INVALID_STATE', 'Only a sent proposal can be shortlisted');
  return serializers.proposal(updated, ctx);
}

async function decline(customer, id) {
  const { p, task } = await ownedByCustomer(customer, id);
  const ctx = await privacy.context(customer);
  if (p.status === 'declined') return serializers.proposal(p, ctx);
  const updated = await Proposal.findOneAndUpdate({ _id: id, status: { $in: ACTIVE } }, { status: 'declined' }, { new: true }).lean();
  if (!updated) throw ApiError.conflict('INVALID_STATE', 'This proposal can no longer be declined');
  await releaseSlot(p.task);
  await notifications.notify(p.helper, 'proposal_declined', 'Proposal declined', `Your proposal for "${task.title}" was declined.`, { taskId: String(task._id), proposalId: id });
  return serializers.proposal(updated, ctx);
}

async function rollbackAccept(task, proposal, previousOthers) {
  await Task.updateOne({ _id: task._id, status: 'booked' }, { status: 'open', $unset: { acceptedProposal: 1 } });
  await Proposal.updateOne({ _id: proposal._id }, { status: proposal.status });
  await Promise.all(['sent', 'shortlisted'].map((s) => Proposal.updateMany({ _id: { $in: previousOthers.filter((o) => o.status === s).map((o) => o._id) } }, { status: s })));
}

/**
 * BR-01 / FR-PRO-10. The atomic guard is the task status flip open -> booked; exactly one concurrent
 * accept can pass it. Later steps are compensated if they fail (works on standalone MongoDB too).
 */
async function accept(customer, id) {
  const { p, task } = await ownedByCustomer(customer, id);
  if (p.status === 'accepted') {
    const existing = await Booking.findOne({ proposal: id });
    if (!existing) throw ApiError.conflict('ACCEPT_IN_PROGRESS', 'This proposal is being accepted; retry shortly');
    return { idempotent: true, booking: await bookingService.view(customer, existing) };
  }
  if (!ACTIVE.includes(p.status)) throw ApiError.conflict('INVALID_STATE', `A ${p.status} proposal cannot be accepted`);
  const helperUser = await User.findById(p.helper).select('status').lean();
  if (!helperUser || helperUser.status !== 'active' || (await blockService.isBlocked(customer.id, String(p.helper)))) {
    throw ApiError.conflict('HELPER_UNAVAILABLE', 'This helper is no longer available');
  }
  const settings = await getSettings();
  const guard = await Task.findOneAndUpdate(
    { _id: task._id, customer: customer.id, status: 'open', scheduledAt: { $gt: new Date() } },
    { $set: { status: 'booked', acceptedProposal: p._id } }, { new: true },
  ).lean();
  if (!guard) throw ApiError.conflict('TASK_NOT_OPEN', 'This task is no longer open');
  const others = await Proposal.find({ task: task._id, _id: { $ne: p._id }, status: { $in: ACTIVE } }).select('_id helper status').lean();
  let booking;
  try {
    const claimed = await Proposal.findOneAndUpdate({ _id: p._id, status: { $in: ACTIVE } }, { status: 'accepted' });
    if (!claimed) throw ApiError.conflict('INVALID_STATE', 'This proposal can no longer be accepted');
    await Proposal.updateMany({ _id: { $in: others.map((o) => o._id) } }, { status: 'declined' });
    booking = await bookingService.createForAccepted(guard, p, settings);
  } catch (err) {
    await rollbackAccept(task, p, others);
    throw err;
  }
  await notifications.notify(p.helper, 'proposal_accepted', 'Proposal accepted', `Your proposal for "${task.title}" was accepted.`, { taskId: String(task._id), bookingId: String(booking._id) });
  await notifications.notifyMany(others.map((o) => o.helper), 'proposal_declined', 'Proposal not selected', `"${task.title}" was booked with another helper.`, { taskId: String(task._id) });
  socket.emitToUser(p.helper, 'booking:updated', { bookingId: String(booking._id), status: 'accepted' });
  return { idempotent: false, booking: await bookingService.view(customer, booking) };
}

module.exports = { create, listForTask, listMine, update, withdraw, shortlist, decline, accept, releaseSlot };