const { app, request, registerUser, makeAdmin, bearer, bookedFlow, setStatus, walkTo, clearDb } = require('./helpers/factory');
const { png } = require('./helpers/files');
const { Booking, Payment, Task, Notification, Complaint, HelperProfile, User } = require('../src/models');
const { BOOKING_STATUSES, BOOKING_TRANSITIONS, HELPER_STATUS_STEPS } = require('../src/config/constants');
const jobs = require('../src/services/jobsService');

const api = (p) => `/api/v1${p}`;
beforeEach(clearDb);

describe('state machine - every (from, to) pair (FR-EXE-02)', () => {
  const pairs = [];
  BOOKING_STATUSES.forEach((from) => HELPER_STATUS_STEPS.forEach((to) => pairs.push([from, to, from !== to && BOOKING_TRANSITIONS[from].includes(to)])));

  test.each(pairs)('%s -> %s', async (from, to, legal) => {
    const { h, booking } = await bookedFlow();
    await Booking.updateOne({ _id: booking.id }, { status: from, statusHistory: [{ status: from, at: new Date() }] });
    const r = await setStatus(h, booking.id, to, { note: 'n' });
    const after = await Booking.findById(booking.id).lean();
    if (from === to) {
      expect(r.status).toBe(200); // idempotent
      expect(after.statusHistory).toHaveLength(1);
    } else if (legal) {
      expect(r.status).toBe(200);
      expect(after.status).toBe(to);
      expect(after.statusHistory).toHaveLength(2);
      expect(after.statusHistory[1]).toMatchObject({ status: to, note: 'n', by: 'helper' });
    } else {
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('ILLEGAL_TRANSITION');
      expect(r.body.error.details).toMatchObject({ from, to });
      expect(after.status).toBe(from);
      expect(after.statusHistory).toHaveLength(1);
    }
  });

  test('on_the_way may be skipped; full happy path records timestamps and notifies the customer', async () => {
    const { c, h, booking } = await bookedFlow();
    await walkTo(h, booking.id, ['checked_in', 'in_progress', 'completed']);
    const b = await Booking.findById(booking.id).lean();
    expect(b.statusHistory.map((s) => s.status)).toEqual(['accepted', 'checked_in', 'in_progress', 'completed']);
    expect(b.checkInAt).toBeTruthy();
    expect(b.completedAt).toBeTruthy();
    expect(Math.round((b.autoConfirmDeadline - b.completedAt) / 3600000)).toBe(48);
    expect((await Task.findById(b.task)).status).toBe('in_progress');
    expect(await Notification.countDocuments({ user: c.id, type: 'booking_status' })).toBe(2);
    expect(await Notification.countDocuments({ user: c.id, type: 'completion_requested' })).toBe(1);
    const view = await request(app).get(api(`/bookings/${booking.id}`)).set(bearer(c));
    expect(view.body.data.statusHistory).toHaveLength(4);
    view.body.data.statusHistory.forEach((s) => expect(s.at).toBeTruthy()); // FR-EXE-04
  });

  test('no backwards moves and no skipping to completed', async () => {
    const { h, booking } = await bookedFlow();
    await walkTo(h, booking.id, ['on_the_way', 'checked_in']);
    expect((await setStatus(h, booking.id, 'on_the_way')).status).toBe(409);
    expect((await setStatus(h, booking.id, 'completed')).status).toBe(409);
    expect((await Booking.findById(booking.id)).status).toBe('checked_in');
  });

  test('only the booking helper can advance; customer 403; other helper 404; invalid values 400', async () => {
    const { c, h, booking } = await bookedFlow();
    const other = await registerUser('helper');
    expect((await setStatus(c, booking.id, 'on_the_way')).status).toBe(403);
    expect((await setStatus(other, booking.id, 'on_the_way')).status).toBe(404);
    expect((await request(app).post(api(`/bookings/${booking.id}/status`)).send({ status: 'on_the_way' })).status).toBe(401);
    for (const bad of ['confirmed', 'cancelled', 'accepted', 'bogus', undefined]) expect((await setStatus(h, booking.id, bad)).status).toBe(400);
    expect((await Booking.findById(booking.id)).status).toBe('accepted');
  });

  test('concurrent identical status updates: one transition, history appended once', async () => {
    const { h, booking } = await bookedFlow();
    const rs = await Promise.all([1, 2, 3].map(() => setStatus(h, booking.id, 'checked_in')));
    expect(rs.some((r) => r.status === 200)).toBe(true);
    expect((await Booking.findById(booking.id)).statusHistory.filter((s) => s.status === 'checked_in')).toHaveLength(1);
  });
});

describe('recurring occurrences (FR-EXE-07)', () => {
  const recurring = () => {
    const start = new Date(Date.now() + 2 * 86400000);
    return { scheduledAt: start.toISOString(), scheduleType: 'recurring', recurrence: { frequency: 'daily', endDate: new Date(start.getTime() + 1.5 * 86400000).toISOString() } };
  };

  test('each occurrence has its own timeline; booking completes after the last one', async () => {
    const { c, h, booking } = await bookedFlow(recurring());
    expect(booking.occurrences).toHaveLength(2);
    const s1 = await setStatus(h, booking.id, 'checked_in');
    expect(s1.body.data.status).toBe('checked_in');
    expect(s1.body.data.occurrences[0].status).toBe('checked_in');
    expect(s1.body.data.occurrences[1].status).toBe('accepted');
    await setStatus(h, booking.id, 'in_progress');
    const done1 = await setStatus(h, booking.id, 'completed');
    expect(done1.body.data.status).toBe('in_progress'); // one occurrence left
    expect(done1.body.data.occurrences[0].completedAt).toBeTruthy();
    expect((await setStatus(h, booking.id, 'checked_in', { occurrenceIndex: 1 })).body.data.occurrences[1].status).toBe('checked_in');
    await setStatus(h, booking.id, 'in_progress');
    const last = await setStatus(h, booking.id, 'completed');
    expect(last.body.data.status).toBe('completed');
    expect(last.body.data.autoConfirmDeadline).toBeTruthy();
    expect((await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(c))).body.data.status).toBe('confirmed');
  });

  test('occurrences must be done in order; bad index 404; idempotent repeat', async () => {
    const { h, booking } = await bookedFlow(recurring());
    const out = await setStatus(h, booking.id, 'on_the_way', { occurrenceIndex: 1 });
    expect(out.status).toBe(409);
    expect(out.body.error.code).toBe('OCCURRENCE_OUT_OF_ORDER');
    expect((await setStatus(h, booking.id, 'on_the_way', { occurrenceIndex: 9 })).status).toBe(404);
    await setStatus(h, booking.id, 'on_the_way');
    await setStatus(h, booking.id, 'on_the_way');
    expect((await Booking.findById(booking.id)).occurrences[0].statusHistory.filter((s) => s.status === 'on_the_way')).toHaveLength(1);
    expect((await setStatus(h, booking.id, 'completed')).status).toBe(409); // occurrence still on_the_way
  });
});

describe('notes and proof photo (FR-EXE-03)', () => {
  test('notes by both parties; not on cancelled bookings', async () => {
    const { c, h, booking } = await bookedFlow();
    expect((await request(app).post(api(`/bookings/${booking.id}/notes`)).set(bearer(h)).send({ text: 'Arrived early' })).body.data.notes).toHaveLength(1);
    const r = await request(app).post(api(`/bookings/${booking.id}/notes`)).set(bearer(c)).send({ text: 'Thanks!' });
    expect(r.body.data.notes.map((n) => n.text)).toEqual(['Arrived early', 'Thanks!']);
    expect((await request(app).post(api(`/bookings/${booking.id}/notes`)).set(bearer(c)).send({ text: '' })).status).toBe(400);
    const stranger = await registerUser('customer');
    expect((await request(app).post(api(`/bookings/${booking.id}/notes`)).set(bearer(stranger)).send({ text: 'hi' })).status).toBe(404);
    await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'Plans changed' });
    expect((await request(app).post(api(`/bookings/${booking.id}/notes`)).set(bearer(c)).send({ text: 'late' })).status).toBe(409);
  });

  test('proof photo: helper only, while working/completed, max 5, streamed to parties and admin only', async () => {
    const { c, h, booking } = await bookedFlow();
    const up = (u) => request(app).post(api(`/bookings/${booking.id}/proof`)).set(bearer(u)).attach('photo', png(), { filename: 'p.png', contentType: 'image/png' });
    expect((await up(h)).status).toBe(409); // too early
    await walkTo(h, booking.id, ['checked_in', 'in_progress']);
    expect((await up(c)).status).toBe(403);
    const ok = await up(h);
    expect(ok.status).toBe(200);
    expect(ok.body.data.proofPhotos[0].url).toBe(`/api/v1/bookings/${booking.id}/proof/0`);
    expect(JSON.stringify(ok.body)).not.toMatch(/uploads|\.png/);
    for (let i = 0; i < 4; i += 1) await up(h);
    const sixth = await up(h);
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe('PROOF_LIMIT');
    expect((await request(app).post(api(`/bookings/${booking.id}/proof`)).set(bearer(h)).attach('photo', Buffer.from('nope'), { filename: 'a.png', contentType: 'image/png' })).body.error.code).toBe('INVALID_FILE');
    expect((await request(app).post(api(`/bookings/${booking.id}/proof`)).set(bearer(h))).body.error.code).toBe('FILE_REQUIRED');

    const admin = await makeAdmin();
    const stranger = await registerUser('helper');
    const url = api(`/bookings/${booking.id}/proof/0`);
    expect((await request(app).get(url).set(bearer(c))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(h))).headers['content-type']).toBe('image/png');
    expect((await request(app).get(url).set(bearer(admin))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(stranger))).status).toBe(404);
    expect((await request(app).get(api(`/bookings/${booking.id}/proof/9`)).set(bearer(c))).status).toBe(400);
  });
});

describe('confirm and report problem (FR-EXE-05)', () => {
  test('customer confirms after completion: confirmed, task completed, completedTasks +1, helper notified, idempotent', async () => {
    const { c, h, booking, task } = await bookedFlow();
    expect((await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(c))).status).toBe(409); // not completed yet
    await walkTo(h, booking.id, ['checked_in', 'in_progress', 'completed']);
    expect((await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(h))).status).toBe(403);
    const r = await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(c));
    expect(r.body.data).toMatchObject({ status: 'confirmed' });
    expect(r.body.data.confirmedAt).toBeTruthy();
    expect((await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(c))).status).toBe(200);
    expect((await Task.findById(task.id)).status).toBe('completed');
    expect((await HelperProfile.findOne({ user: h.id })).completedTasks).toBe(1);
    expect(await Notification.countDocuments({ user: h.id, type: 'booking_status' })).toBe(1);
  });

  test('report a problem creates a complaint and disputes the booking; not after the window; helper cannot', async () => {
    const { c, h, booking } = await bookedFlow();
    await walkTo(h, booking.id, ['checked_in', 'in_progress', 'completed']);
    const body = { reason: 'Task not done', details: 'Medicine was never delivered' };
    expect((await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(h)).send(body)).status).toBe(403);
    expect((await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(c)).send({ reason: 'x' })).status).toBe(400);
    const r = await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(c)).send(body);
    expect(r.status).toBe(200);
    expect(r.body.data.booking.status).toBe('disputed');
    const complaint = await Complaint.findOne({ booking: booking.id }).lean();
    expect(complaint).toMatchObject({ source: 'problem_after_completion', status: 'open', reason: 'Task not done' });
    expect(String(complaint.reporter)).toBe(c.id);
    expect(String(complaint.subjectUser)).toBe(h.id);
    const again = await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(c)).send(body);
    expect(again.body.data.complaintId).toBe(String(complaint._id));
    expect(await Complaint.countDocuments({ booking: booking.id })).toBe(1);
    expect((await request(app).post(api(`/bookings/${booking.id}/confirm`)).set(bearer(c))).status).toBe(409);
  });

  test('cannot report before completion or after the 48 h window', async () => {
    const { c, h, booking } = await bookedFlow();
    expect((await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(c)).send({ reason: 'Too early' })).body.error.code).toBe('ILLEGAL_TRANSITION');
    await walkTo(h, booking.id, ['checked_in', 'in_progress', 'completed']);
    await Booking.updateOne({ _id: booking.id }, { autoConfirmDeadline: new Date(Date.now() - 1000) });
    const r = await request(app).post(api(`/bookings/${booking.id}/report-problem`)).set(bearer(c)).send({ reason: 'Too late' });
    expect(r.body.error.code).toBe('WINDOW_CLOSED');
    expect((await Booking.findById(booking.id)).status).toBe('completed');
  });
});

describe('auto-confirm job after 48 hours (FR-EXE-05)', () => {
  test('confirms overdue completed bookings once, with a system note; leaves others alone', async () => {
    const a = await bookedFlow(); const b = await bookedFlow(); const d = await bookedFlow();
    for (const f of [a, b, d]) await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await Booking.updateOne({ _id: a.booking.id }, { autoConfirmDeadline: new Date(Date.now() - 1000) });
    await Booking.updateOne({ _id: d.booking.id }, { status: 'disputed', autoConfirmDeadline: new Date(Date.now() - 1000) });
    expect(await jobs.autoConfirm()).toBe(1);
    const ba = await Booking.findById(a.booking.id).lean();
    expect(ba.status).toBe('confirmed');
    expect(ba.statusHistory[ba.statusHistory.length - 1]).toMatchObject({ status: 'confirmed', by: 'system' });
    expect((await Task.findById(a.task.id)).status).toBe('completed');
    expect((await HelperProfile.findOne({ user: a.h.id })).completedTasks).toBe(1);
    expect((await Booking.findById(b.booking.id)).status).toBe('completed'); // deadline not reached
    expect((await Booking.findById(d.booking.id)).status).toBe('disputed');
    expect(await Notification.countDocuments({ user: a.c.id, title: 'Completion auto-confirmed' })).toBe(1);
    expect(await jobs.autoConfirm()).toBe(0);
    expect((await HelperProfile.findOne({ user: a.h.id })).completedTasks).toBe(1);
  });

  test('customer confirm racing the job counts the task exactly once', async () => {
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await Booking.updateOne({ _id: f.booking.id }, { autoConfirmDeadline: new Date(Date.now() - 1000) });
    await Promise.all([jobs.autoConfirm(), request(app).post(api(`/bookings/${f.booking.id}/confirm`)).set(bearer(f.c))]);
    expect((await Booking.findById(f.booking.id)).status).toBe('confirmed');
    expect((await HelperProfile.findOne({ user: f.h.id })).completedTasks).toBe(1);
  });
});

describe('cancellation (FR-EXE-06, BR-07)', () => {
  test.each([['customer'], ['helper']])('%s cancels before check-in: cancelled, count +1, payment void, task cancelled, other notified', async (who) => {
    const { c, h, booking, task } = await bookedFlow();
    const actor = who === 'customer' ? c : h; const other = who === 'customer' ? h : c;
    expect((await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(actor)).send({})).status).toBe(400);
    const r = await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(actor)).send({ reason: 'Something came up' });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe('cancelled');
    expect(r.body.data.cancellation).toMatchObject({ by: actor.id, reason: 'Something came up' });
    expect((await User.findById(actor.id)).cancellationCount).toBe(1);
    expect((await User.findById(other.id)).cancellationCount).toBe(0);
    expect((await Payment.findOne({ booking: booking.id })).status).toBe('void');
    expect((await Task.findById(task.id)).status).toBe('cancelled');
    expect(await Notification.countDocuments({ user: other.id, title: 'Booking cancelled' })).toBe(1);
    expect((await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(actor)).send({ reason: 'again again' })).status).toBe(200); // idempotent
    expect((await User.findById(actor.id)).cancellationCount).toBe(1);
  });

  test('cancel is allowed while on_the_way', async () => {
    const { c, h, booking } = await bookedFlow();
    await walkTo(h, booking.id, ['on_the_way']);
    expect((await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'Not needed' })).status).toBe(200);
  });

  test.each(['checked_in', 'in_progress'])('cancel after check-in (%s) is rejected and raises a late_cancellation complaint once', async (status) => {
    const { c, h, booking } = await bookedFlow();
    await walkTo(h, booking.id, status === 'checked_in' ? ['checked_in'] : ['checked_in', 'in_progress']);
    const r = await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'I changed my mind' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('CANCELLATION_NOT_ALLOWED');
    const complaint = await Complaint.findOne({ booking: booking.id }).lean();
    expect(complaint).toMatchObject({ source: 'late_cancellation', status: 'open' });
    expect(r.body.error.details.complaintId).toBe(String(complaint._id));
    expect(String(complaint.reporter)).toBe(c.id);
    expect(String(complaint.subjectUser)).toBe(h.id);
    await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'I changed my mind' });
    expect(await Complaint.countDocuments({ booking: booking.id })).toBe(1);
    const b = await Booking.findById(booking.id);
    expect(b.status).toBe(status);
    expect((await User.findById(c.id)).cancellationCount).toBe(0);
    expect((await Payment.findOne({ booking: booking.id })).status).toBe('pending');
  });

  test('completed/confirmed bookings cannot be cancelled; strangers get 404', async () => {
    const { c, h, booking } = await bookedFlow();
    const stranger = await registerUser('customer');
    expect((await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(stranger)).send({ reason: 'nope nope' })).status).toBe(404);
    await walkTo(h, booking.id, ['checked_in', 'in_progress', 'completed']);
    expect((await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'too late' })).body.error.code).toBe('INVALID_STATE');
  });

  test('after cancellation the counterpart contact details are hidden again', async () => {
    const { c, h, booking } = await bookedFlow();
    const before = await request(app).get(api(`/bookings/${booking.id}`)).set(bearer(h));
    expect(before.body.data.customer.phone).toBe(c.phone);
    expect(before.body.data.task.address).toBe('Pulchowk, house 12');
    await request(app).post(api(`/bookings/${booking.id}/cancel`)).set(bearer(c)).send({ reason: 'Plans changed' });
    const after = await request(app).get(api(`/bookings/${booking.id}`)).set(bearer(h));
    expect(after.body.data.customer.phone).toBeUndefined();
    expect(after.body.data.task.address).toBeUndefined();
  });
});

describe('booking list and detail (FR-EXE-01)', () => {
  test('both parties see service, helper, time, place, price; lists are scoped, filtered and paginated', async () => {
    const { c, h, booking } = await bookedFlow();
    const other = await registerUser('customer');
    const asC = await request(app).get(api(`/bookings/${booking.id}`)).set(bearer(c));
    expect(asC.body.data).toMatchObject({ agreedPrice: 600, status: 'accepted' });
    expect(asC.body.data.task).toMatchObject({ title: 'Errands', area: 'Lalitpur', address: 'Pulchowk, house 12' });
    expect(asC.body.data.helper).toMatchObject({ id: h.id, phone: h.phone });
    expect(asC.body.data.customer.phone).toBe(c.phone);
    expect((await request(app).get(api(`/bookings/${booking.id}`)).set(bearer(other))).status).toBe(404);
    const l = await request(app).get(api('/bookings?status=accepted&limit=1')).set(bearer(h));
    expect(l.body.meta).toMatchObject({ page: 1, limit: 1, total: 1 });
    expect((await request(app).get(api('/bookings?status=confirmed')).set(bearer(c))).body.data).toHaveLength(0);
    expect((await request(app).get(api('/bookings')).set(bearer(other))).body.meta.total).toBe(0);
    expect((await request(app).get(api('/bookings?status=bogus')).set(bearer(c))).status).toBe(400);
  });
});
