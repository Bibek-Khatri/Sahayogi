'use strict';
const { Booking, Payment, Task, User, HelperProfile, Complaint } = require('../models');
const { BOOKING_TRANSITIONS, LIMITS } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const { addInterval, addHours } = require('../utils/dates');
const serializers = require('../utils/serializers');
const privacy = require('./privacyService');
const paymentService = require('./paymentService');
const notifications = require('./notificationService');
const complaints = require('./complaintService');
const socket = require('./socketService');

/* ---------- creation and serialisation ---------- */

/** FR-EXE-07: one tracked occurrence per scheduled date (cap 52). */
function buildOccurrences(task, now) {
  if (task.scheduleType !== 'recurring' || !task.recurrence || !task.recurrence.frequency) return [];
  const out = [];
  for (let i = 0; i < LIMITS.MAX_OCCURRENCES; i += 1) {
    const date = addInterval(task.scheduledAt, task.recurrence.frequency, i);
    if (date > task.recurrence.endDate) break;
    out.push({ date, status: 'accepted', statusHistory: [{ status: 'accepted', at: now }] });
  }
  return out;
}

/** Creates the booking and its pending payment; the payment failing removes the booking again. */
async function createForAccepted(task, proposal, settings) {
  const now = new Date();
  const booking = await Booking.create({
    task: task._id, customer: task.customer, helper: proposal.helper, proposal: proposal._id, agreedPrice: proposal.price,
    status: 'accepted', statusHistory: [{ status: 'accepted', at: now, by: 'customer' }], occurrences: buildOccurrences(task, now),
  });
  try {
    await paymentService.createForBooking(booking, settings.commissionRate);
  } catch (err) {
    await Booking.deleteOne({ _id: booking._id });
    throw err;
  }
  return booking;
}

/** Serialises bookings for a viewer, applying the privacy context to phones/addresses. */
async function hydrate(bookings, viewer) {
  if (!bookings.length) return [];
  const ctx = await privacy.context(viewer);
  const [tasks, users, profiles, payments] = await Promise.all([
    Task.find({ _id: { $in: bookings.map((b) => b.task) } }).lean(),
    User.find({ _id: { $in: bookings.flatMap((b) => [b.customer, b.helper]) } }).lean(),
    HelperProfile.find({ user: { $in: bookings.map((b) => b.helper) } }).lean(),
    Payment.find({ booking: { $in: bookings.map((b) => b._id) } }).lean(),
  ]);
  const by = (arr, key) => new Map(arr.map((x) => [String(x[key]), x]));
  const T = by(tasks, '_id'); const U = by(users, '_id'); const P = by(profiles, 'user'); const PM = by(payments, 'booking');
  return bookings.map((b) => serializers.booking(b, ctx, {
    taskDoc: T.get(String(b.task)), customer: U.get(String(b.customer)), helper: U.get(String(b.helper)),
    profile: P.get(String(b.helper)), paymentDoc: PM.get(String(b._id)),
  }));
}

const view = async (viewer, booking) => (await hydrate([booking.toObject ? booking.toObject() : booking], viewer))[0];

/** Booking visible to a party (or admin); anyone else gets 404. `as` restricts to one side. */
async function findFor(viewer, id, as) {
  const b = await Booking.findById(id);
  const party = b && (viewer.role === 'admin' || String(b.customer) === viewer.id || String(b.helper) === viewer.id);
  const sideOk = !as || (as === 'customer' ? String(b.customer) === viewer.id : String(b.helper) === viewer.id);
  if (!b || !party || !sideOk) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  return b;
}

async function list(viewer, { status, skip, limit }) {
  const filter = { $or: [{ customer: viewer.id }, { helper: viewer.id }], ...(status ? { status } : {}) };
  const [rows, total] = await Promise.all([Booking.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Booking.countDocuments(filter)]);
  return { rows: await hydrate(rows, viewer), total };
}

const get = async (viewer, id) => view(viewer, await findFor(viewer, id));

/* ---------- state machine ---------- */

const TITLES = { on_the_way: 'Helper is on the way', checked_in: 'Helper checked in', in_progress: 'Work in progress', confirmed: 'Completion confirmed', cancelled: 'Booking cancelled', disputed: 'Problem reported' };

function notifyBooking(b, toUser, type, title, body) {
  socket.emitToUser(String(b.customer), 'booking:updated', { bookingId: String(b._id), status: b.status });
  socket.emitToUser(String(b.helper), 'booking:updated', { bookingId: String(b._id), status: b.status });
  return notifications.notify(toUser, type, title, body, { bookingId: String(b._id), taskId: String(b.task), status: b.status });
}

const illegal = (from, to) => ApiError.conflict('ILLEGAL_TRANSITION', `A booking cannot move from "${from}" to "${to}"`, { from, to, allowed: BOOKING_TRANSITIONS[from] || [] });

/** The only place a booking status changes: table check + compare-and-set on the previous status. */
async function applyTransition(booking, to, { by, note, extra = {} }) {
  const from = booking.status;
  if (!(BOOKING_TRANSITIONS[from] || []).includes(to)) throw illegal(from, to);
  const updated = await Booking.findOneAndUpdate(
    { _id: booking._id, status: from },
    { $set: { status: to, ...extra }, $push: { statusHistory: { status: to, at: new Date(), note, by } } },
    { new: true },
  );
  if (!updated) throw ApiError.conflict('CONFLICT', 'The booking was changed by someone else; reload and retry');
  return updated;
}

const syncTask = (b, status) => Task.updateOne({ _id: b.task }, { status });

async function advanceOccurrence(b, status, note, occurrenceIndex) {
  if (!['accepted', 'on_the_way', 'checked_in', 'in_progress'].includes(b.status)) throw illegal(b.status, status);
  const firstOpen = b.occurrences.findIndex((o) => o.status !== 'completed');
  const idx = occurrenceIndex === undefined ? firstOpen : occurrenceIndex;
  if (idx < 0 || idx >= b.occurrences.length) throw ApiError.notFound('OCCURRENCE_NOT_FOUND', 'No such occurrence');
  const occ = b.occurrences[idx];
  if (occ.status === status) return { booking: b, changed: false }; // idempotent
  if (idx !== firstOpen) throw ApiError.conflict('OCCURRENCE_OUT_OF_ORDER', 'Finish earlier occurrences first', { nextOccurrenceIndex: firstOpen });
  if (!(BOOKING_TRANSITIONS[occ.status] || []).includes(status)) throw illegal(occ.status, status);
  const now = new Date();
  const set = { [`occurrences.${idx}.status`]: status };
  if (status === 'checked_in') set[`occurrences.${idx}.checkInAt`] = now;
  if (status === 'completed') set[`occurrences.${idx}.completedAt`] = now;
  let updated = await Booking.findOneAndUpdate(
    { _id: b._id, status: b.status, [`occurrences.${idx}.status`]: occ.status },
    { $set: set, $push: { [`occurrences.${idx}.statusHistory`]: { status, at: now, note, by: 'helper' } } },
    { new: true },
  );
  if (!updated) throw ApiError.conflict('CONFLICT', 'The booking was changed by someone else; reload and retry');
  let target = null;
  if (status === 'on_the_way' && updated.status === 'accepted') target = 'on_the_way';
  if (status === 'checked_in' && ['accepted', 'on_the_way'].includes(updated.status)) target = 'checked_in';
  if (status === 'in_progress' && updated.status === 'checked_in') target = 'in_progress';
  if (status === 'completed' && updated.occurrences.every((o) => o.status === 'completed')) target = 'completed';
  if (target) updated = await applyTransition(updated, target, { by: 'helper', note, extra: stampsFor(target) });
  return { booking: updated, changed: true, bookingStatusChanged: !!target };
}

const stampsFor = (to) => {
  const now = new Date();
  if (to === 'checked_in') return { checkInAt: now };
  if (to === 'completed') return { completedAt: now, autoConfirmDeadline: addHours(now, LIMITS.AUTO_CONFIRM_HOURS) };
  return {};
};

/** FR-EXE-02: only the booking's helper advances; idempotent when the status is already set. */
async function advance(helper, id, { status, note, occurrenceIndex }) {
  const b = await Booking.findOne({ _id: id, helper: helper.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  let result;
  if (b.occurrences.length) {
    result = await advanceOccurrence(b, status, note, occurrenceIndex);
  } else if (b.status === status) {
    result = { booking: b, changed: false };
  } else {
    result = { booking: await applyTransition(b, status, { by: 'helper', note, extra: stampsFor(status) }), changed: true, bookingStatusChanged: true };
  }
  const { booking, changed } = result;
  if (changed) {
    if (result.bookingStatusChanged && ['checked_in', 'in_progress'].includes(booking.status)) await Task.updateOne({ _id: booking.task, status: 'booked' }, { status: 'in_progress' });
    const completed = status === 'completed' && booking.status === 'completed';
    await notifyBooking(booking, booking.customer, completed ? 'completion_requested' : 'booking_status',
      completed ? 'Task completed - please confirm' : TITLES[status] || 'Booking update',
      completed ? 'Confirm completion or report a problem within 48 hours.' : `${helper.name}: ${TITLES[status] || status}`);
  }
  return view(helper, booking);
}

async function addNote(user, id, text) {
  const b = await findFor(user, id);
  if (user.role === 'admin' || b.status === 'cancelled') throw ApiError.conflict('INVALID_STATE', 'Notes cannot be added to this booking');
  if (b.notes.length >= 50) throw ApiError.conflict('NOTE_LIMIT', 'Too many notes on this booking');
  const updated = await Booking.findByIdAndUpdate(id, { $push: { notes: { by: user.id, text, at: new Date() } } }, { new: true });
  return view(user, updated);
}

/** FR-EXE-03: optional proof photo while finishing (in progress or completed). */
async function addProof(helper, id, file) {
  if (!file) throw ApiError.badRequest('FILE_REQUIRED', 'Attach an image in the "photo" field');
  const b = await Booking.findOne({ _id: id, helper: helper.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  if (!['in_progress', 'completed'].includes(b.status)) throw ApiError.conflict('INVALID_STATE', 'Proof photos can be added while the work is in progress or just completed');
  const updated = await Booking.findOneAndUpdate(
    { _id: id, 'proofPhotos.4': { $exists: false } },
    { $push: { proofPhotos: { path: `proof/${id}/${file.filename}`, mime: file.mimetype, at: new Date() } } },
    { new: true },
  );
  if (!updated) throw ApiError.conflict('PROOF_LIMIT', `At most ${LIMITS.MAX_PROOF_PHOTOS} proof photos per booking`);
  return view(helper, updated);
}

async function proofPath(viewer, id, index) {
  const b = await findFor(viewer, id);
  const p = b.proofPhotos[index];
  if (!p) throw ApiError.notFound('NOT_FOUND', 'Photo not found');
  return p.path;
}

/** Confirms completion once (customer, admin dispute outcome or the 48 h job). */
async function confirmBooking(booking, { by, note }) {
  const updated = await applyTransition(booking, 'confirmed', { by, note, extra: { confirmedAt: new Date() } });
  await HelperProfile.updateOne({ user: updated.helper }, { $inc: { completedTasks: 1 } });
  await syncTask(updated, 'completed');
  await notifyBooking(updated, updated.helper, 'booking_status', TITLES.confirmed, 'The customer confirmed the task is complete.');
  if (by === 'system') await notifications.notify(updated.customer, 'booking_status', 'Completion auto-confirmed', 'No response within 48 hours, so the task was confirmed.', { bookingId: String(updated._id), taskId: String(updated.task) });
  return updated;
}

async function confirm(customer, id) {
  const b = await Booking.findOne({ _id: id, customer: customer.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status === 'confirmed') return view(customer, b); // idempotent
  if (b.status !== 'completed') throw illegal(b.status, 'confirmed'); // disputed bookings are settled by the admin
  return view(customer, await confirmBooking(b, { by: 'customer' }));
}

/** FR-EXE-05: the 48-hour auto-confirm job. Returns how many bookings were confirmed. */
async function autoConfirmOverdue(now = new Date()) {
  const due = await Booking.find({ status: 'completed', autoConfirmDeadline: { $lte: now } }).lean();
  let count = 0;
  for (const b of due) {
    try {
      await confirmBooking(b, { by: 'system', note: 'Auto-confirmed after 48 hours without a response' });
      count += 1;
    } catch (err) {
      if (!(err instanceof ApiError)) throw err; // someone else confirmed/disputed it first
    }
  }
  return count;
}

async function reportProblem(customer, id, { reason, details }) {
  const b = await Booking.findOne({ _id: id, customer: customer.id });
  if (!b) throw ApiError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
  if (b.status === 'disputed') {
    const existing = await Complaint.findOne({ booking: id, source: 'problem_after_completion' }).lean();
    return { booking: await view(customer, b), complaintId: existing ? String(existing._id) : null };
  }
  if (b.status === 'completed' && b.autoConfirmDeadline && b.autoConfirmDeadline < new Date()) throw ApiError.conflict('WINDOW_CLOSED', 'The 48-hour window to report a problem has passed');
  const updated = await applyTransition(b, 'disputed', { by: 'customer', note: reason });
  const complaint = await complaints.createSystem({ reporter: customer.id, subjectUser: b.helper, booking: b._id, reason, details, source: 'problem_after_completion' });
  await notifyBooking(updated, updated.helper, 'booking_status', TITLES.disputed, 'The customer reported a problem. An administrator will review it.');
  return { booking: await view(customer, updated), complaintId: String(complaint._id) };
}

/** FR-EXE-06 / BR-07: cancel before check-in; after check-in a complaint is raised instead. */
async function cancel(user, id, { reason }) {
  const b = await findFor(user, id);
  if (user.role === 'admin') throw ApiError.forbidden('FORBIDDEN', 'Use the complaint resolution to cancel a disputed booking');
  if (b.status === 'cancelled') return view(user, b); // idempotent
  const other = String(b.customer) === user.id ? b.helper : b.customer;
  if (['accepted', 'on_the_way'].includes(b.status)) {
    const updated = await applyTransition(b, 'cancelled', { by: user.role, note: reason, extra: { cancellation: { by: user.id, reason, at: new Date() } } });
    await Promise.all([
      User.updateOne({ _id: user.id }, { $inc: { cancellationCount: 1 } }),
      syncTask(updated, 'cancelled'),
      Payment.updateOne({ booking: id, status: 'pending' }, { status: 'void' }),
    ]);
    await notifyBooking(updated, other, 'booking_status', TITLES.cancelled, `${user.name} cancelled: ${reason}`);
    return view(user, updated);
  }
  if (['checked_in', 'in_progress'].includes(b.status)) {
    const existing = await Complaint.findOne({ booking: id, source: 'late_cancellation', reporter: user.id }).lean();
    const complaint = existing || await complaints.createSystem({ reporter: user.id, subjectUser: other, booking: b._id, reason: 'Cancellation after check-in', details: reason, source: 'late_cancellation' });
    throw ApiError.conflict('CANCELLATION_NOT_ALLOWED', 'A booking cannot be cancelled after check-in. A complaint was sent to the administrator.', { complaintId: String(complaint._id) });
  }
  throw ApiError.conflict('INVALID_STATE', `A ${b.status} booking cannot be cancelled`);
}

module.exports = {
  buildOccurrences, createForAccepted, hydrate, view, findFor, list, get, advance, addNote, addProof, proofPath,
  confirm, confirmBooking, autoConfirmOverdue, reportProblem, cancel, applyTransition, notifyBooking,
};

/** Admin outcome for a disputed booking (complaint resolution): confirm it or cancel it. */
async function settleDisputed(adminId, bookingId, outcome) {
  const b = await Booking.findById(bookingId);
  if (!b || b.status !== 'disputed') throw ApiError.conflict('INVALID_STATE', 'Only a disputed booking can be settled');
  if (outcome === 'confirm') return confirmBooking(b, { by: 'admin', note: 'Settled by administrator' });
  const updated = await applyTransition(b, 'cancelled', { by: 'admin', note: 'Cancelled by administrator after a dispute', extra: { cancellation: { by: adminId, reason: 'Cancelled by administrator after a dispute', at: new Date() } } });
  await Promise.all([syncTask(updated, 'cancelled'), Payment.updateOne({ booking: bookingId, status: 'pending' }, { status: 'void' })]);
  await Promise.all([updated.customer, updated.helper].map((u) => notifyBooking(updated, u, 'booking_status', TITLES.cancelled, 'An administrator cancelled this booking after reviewing the dispute.')));
  return updated;
}
module.exports.settleDisputed = settleDisputed;
