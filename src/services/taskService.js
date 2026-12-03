'use strict';
const { Task, Proposal, Booking, User, HelperProfile } = require('../models');
const { CATEGORIES, LIMITS } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const { addDays, nepalDayRange } = require('../utils/dates');
const { missingBadges } = require('../utils/badges');
const privacy = require('./privacyService');
const blockService = require('./blockService');
const notifications = require('./notificationService');
const { getSettings } = require('./settingsService');

const ACTIVE = ['sent', 'shortlisted'];
const SORTS = { newest: { createdAt: -1 }, soonest: { scheduledAt: 1 }, budget_high: { budget: -1 }, budget_low: { budget: 1 } };

/** FR-TSK-03 / FR-COM-03: notify active, available helpers whose area, skills and badges fit the new task. */
async function notifyMatchingHelpers(task) {
  const badgeFilter = Object.fromEntries(CATEGORIES[task.category].requiredBadges.map((b) => [`badges.${b}`, true]));
  const profiles = await HelperProfile.find({ skills: task.category, serviceAreas: task.area, 'availability.isAvailable': true, ...badgeFilter })
    .select('user').limit(LIMITS.MATCH_NOTIFY_CAP).lean();
  if (!profiles.length) return 0;
  const blocked = new Set(await blockService.blockedEitherWay(task.customer));
  const active = await User.find({ _id: { $in: profiles.map((p) => p.user) }, status: 'active' }).select('_id').lean();
  const ids = active.map((u) => String(u._id)).filter((id) => !blocked.has(id) && id !== String(task.customer));
  await notifications.notifyMany(ids, 'task_matched', 'New task near you', `${task.title} in ${task.area} - NPR ${task.budget}`, { taskId: String(task._id), category: task.category });
  return ids.length;
}

async function create(customer, data) {
  const settings = await getSettings();
  const t = await Task.create({
    customer: customer.id, category: data.category, title: data.title || CATEGORIES[data.category].label, description: data.description,
    scheduledAt: data.scheduledAt, scheduleType: data.scheduleType, recurrence: data.recurrence, area: data.area, address: data.address,
    budget: data.budget, status: 'open', expiresAt: addDays(new Date(), settings.taskExpiryDays),
  });
  await notifyMatchingHelpers(t);
  return serializers.task(t.toObject(), await privacy.context(customer));
}

const bookingIdsFor = async (taskIds) => new Map((await Booking.find({ task: { $in: taskIds } }).select('task').lean()).map((b) => [String(b.task), String(b._id)]));

async function listMine(customer, { status, skip, limit }) {
  const filter = { customer: customer.id, ...(status ? { status } : {}) };
  const [rows, total, ctx] = await Promise.all([
    Task.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Task.countDocuments(filter),
    privacy.context(customer),
  ]);
  const bookings = await bookingIdsFor(rows.map((t) => t._id));
  return { rows: rows.map((t) => serializers.task(t, ctx, { bookingId: bookings.get(String(t._id)) || null })), total };
}

/** FR-PRO-01 + FR-VER-06: matching feed with locked / missingBadges flags. */
async function feed(helper, { category, area, date, sort, skip, limit }) {
  const [profile, settings, blocked] = await Promise.all([HelperProfile.findOne({ user: helper.id }).lean(), getSettings(), blockService.blockedEitherWay(helper.id)]);
  const empty = { rows: [], total: 0 };
  if (!profile) return empty;
  if ((category && !profile.skills.includes(category)) || (area && !profile.serviceAreas.includes(area))) return empty;
  const now = new Date();
  const filter = {
    status: 'open', scheduledAt: { $gt: now }, expiresAt: { $gt: now },
    category: category || { $in: profile.skills }, area: area || { $in: profile.serviceAreas },
    customer: { $nin: blocked }, proposalCount: { $lt: settings.proposalLimit },
  };
  if (date) { const { start, end } = nepalDayRange(date); filter.scheduledAt = { $gte: start > now ? start : now, $lt: end }; }
  const [rows, total, ctx] = await Promise.all([
    Task.find(filter).sort(SORTS[sort]).skip(skip).limit(limit).populate('customer', 'name avatarPath').lean(),
    Task.countDocuments(filter),
    privacy.context(helper),
  ]);
  const mine = await Proposal.find({ helper: helper.id, task: { $in: rows.map((t) => t._id) } }).select('task status').lean();
  const mineByTask = new Map(mine.map((p) => [String(p.task), p]));
  return {
    total,
    rows: rows.map((t) => {
      const missing = missingBadges(profile.badges, t.category);
      const p = mineByTask.get(String(t._id));
      return serializers.task(t, ctx, { locked: missing.length > 0, missingBadges: missing, hasProposed: !!p, myProposalId: p ? String(p._id) : null });
    }),
  };
}

/** Who may read a task: owner, admin, any helper while it is open (unless blocked), or a helper with a proposal/booking. */
async function get(viewer, id) {
  const t = await Task.findById(id).populate('customer', 'name avatarPath').lean();
  const notFound = ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  if (!t) throw notFound;
  const ctx = await privacy.context(viewer);
  const customerId = String(t.customer._id);
  const booking = await Booking.findOne({ task: id }).select('_id helper customer').lean();
  const extra = { bookingId: booking && (viewer.role === 'admin' || [String(booking.customer), String(booking.helper)].includes(viewer.id)) ? String(booking._id) : null };
  if (viewer.role === 'admin' || viewer.id === customerId) return serializers.task(t, ctx, extra);
  if (viewer.role !== 'helper') throw notFound;
  const [mine, profile] = await Promise.all([Proposal.findOne({ task: id, helper: viewer.id }).select('status price').lean(), HelperProfile.findOne({ user: viewer.id }).lean()]);
  const isBookedHelper = booking && String(booking.helper) === viewer.id;
  if (!((t.status === 'open' && !(await blockService.isBlocked(viewer.id, customerId))) || mine || isBookedHelper)) throw notFound;
  const missing = missingBadges(profile ? profile.badges : {}, t.category);
  return serializers.task(t, ctx, { ...extra, locked: missing.length > 0, missingBadges: missing, myProposal: mine ? { id: String(mine._id), status: mine.status, price: mine.price } : null });
}

/** FR-TSK-04: only open tasks can be edited; price/time/location changes notify helpers with active proposals. */
async function update(customer, id, patch) {
  const t = await Task.findOne({ _id: id, customer: customer.id });
  if (!t) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  const next = { scheduleType: t.scheduleType, scheduledAt: t.scheduledAt, recurrence: t.recurrence, ...patch };
  if (next.scheduleType === 'recurring') {
    if (!next.recurrence || !next.recurrence.frequency) throw ApiError.badRequest('VALIDATION_ERROR', 'Recurring tasks need a frequency and end date');
    if (next.recurrence.endDate <= next.scheduledAt) throw ApiError.badRequest('VALIDATION_ERROR', 'End date must be after the start');
  }
  const set = { ...patch };
  if (next.scheduleType === 'one_time') set.recurrence = undefined;
  const changed = ['budget', 'scheduledAt', 'area', 'address'].filter((k) => patch[k] !== undefined && String(patch[k]) !== String(t[k]));
  const updated = await Task.findOneAndUpdate({ _id: id, customer: customer.id, status: 'open' }, { $set: set }, { new: true, runValidators: true }).lean();
  if (!updated) throw ApiError.conflict('TASK_NOT_OPEN', 'Only open tasks can be edited');
  if (changed.length) {
    const proposals = await Proposal.find({ task: id, status: { $in: ACTIVE } }).select('helper').lean();
    await notifications.notifyMany(proposals.map((p) => p.helper), 'task_updated', 'Task updated', `"${updated.title}" changed: ${changed.join(', ')}. Please review your proposal.`, { taskId: id, changed });
  }
  return serializers.task(updated, await privacy.context(customer));
}

async function cancel(customer, id) {
  const t = await Task.findOne({ _id: id, customer: customer.id }).lean();
  if (!t) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  if (t.status === 'cancelled') return serializers.task(t, await privacy.context(customer)); // idempotent
  const updated = await Task.findOneAndUpdate({ _id: id, customer: customer.id, status: 'open' }, { status: 'cancelled' }, { new: true }).lean();
  if (!updated) throw ApiError.conflict('TASK_NOT_OPEN', 'Only open tasks can be cancelled; cancel the booking instead');
  const proposals = await Proposal.find({ task: id, status: { $in: ACTIVE } }).select('helper').lean();
  await Proposal.updateMany({ task: id, status: { $in: ACTIVE } }, { status: 'declined' });
  await notifications.notifyMany(proposals.map((p) => p.helper), 'task_updated', 'Task cancelled', `"${updated.title}" was cancelled by the customer.`, { taskId: id, cancelled: true });
  return serializers.task(updated, await privacy.context(customer));
}

/** FR-TSK-07 (Could): invite a specific matching helper to apply. */
async function invite(customer, id, helperId) {
  const t = await Task.findOne({ _id: id, customer: customer.id, status: 'open' }).lean();
  if (!t) throw ApiError.notFound('TASK_NOT_FOUND', 'Open task not found');
  const [user, profile] = await Promise.all([User.findById(helperId).select('role status').lean(), HelperProfile.findOne({ user: helperId }).lean()]);
  if (!user || user.role !== 'helper' || user.status !== 'active' || !profile) throw ApiError.notFound('HELPER_NOT_FOUND', 'Helper not found');
  if (await blockService.isBlocked(customer.id, helperId)) throw ApiError.notFound('HELPER_NOT_FOUND', 'Helper not found');
  if (!profile.skills.includes(t.category) || !profile.serviceAreas.includes(t.area)) throw ApiError.badRequest('HELPER_NOT_MATCHING', 'This helper does not offer this service in this area');
  if ((t.invitedHelpers || []).some((h) => String(h) === helperId)) return { invited: true };
  if ((t.invitedHelpers || []).length >= LIMITS.MAX_INVITES) throw ApiError.conflict('INVITE_LIMIT', `At most ${LIMITS.MAX_INVITES} invitations per task`);
  await Task.updateOne({ _id: id }, { $addToSet: { invitedHelpers: helperId } });
  await notifications.notify(helperId, 'task_matched', 'You were invited to apply', `${t.title} in ${t.area}`, { taskId: id, invited: true });
  return { invited: true };
}

module.exports = { create, listMine, feed, get, update, cancel, invite };
