const { app, request, registerUser, makeAdmin, makeHelper, createTask, propose, bearer, bookedFlow, walkTo, setSettings, clearDb } = require('./helpers/factory');
const { User, Booking, Task, HelperProfile, Complaint, Notification, Review, Payment } = require('../src/models');

const api = (p) => `/api/v1${p}`;
beforeEach(clearDb);

describe('admin-only access (NFR-SEC-03)', () => {
  const ID = '000000000000000000000000';
  const endpoints = [
    ['get', '/admin/dashboard'], ['get', '/admin/users'], ['get', `/admin/users/${ID}`], ['patch', `/admin/users/${ID}/suspend`], ['patch', `/admin/users/${ID}/reactivate`],
    ['get', '/admin/verifications'], ['get', `/admin/verifications/${ID}`], ['post', `/admin/verifications/${ID}/approve`], ['post', `/admin/verifications/${ID}/reject`],
    ['get', '/admin/complaints'], ['patch', `/admin/complaints/${ID}`], ['get', '/admin/tasks'], ['get', '/admin/proposals'], ['get', '/admin/bookings'],
    ['get', '/admin/payments'], ['get', '/admin/settings'], ['patch', '/admin/settings'], ['get', '/admin/reviews/private'], ['get', '/admin/activity'],
  ];

  test.each(endpoints)('%s %s -> 401 anonymous, 403 customer, 403 helper', async (method, path) => {
    const c = await registerUser('customer'); const h = await registerUser('helper');
    expect((await request(app)[method](api(path)).send({})).status).toBe(401);
    expect((await request(app)[method](api(path)).set(bearer(c)).send({})).status).toBe(403);
    expect((await request(app)[method](api(path)).set(bearer(h)).send({})).status).toBe(403);
  });
});

describe('dashboard and users (FR-ADM-01)', () => {
  test('dashboard counts', async () => {
    const admin = await makeAdmin();
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in']);
    await request(app).post(api(`/bookings/${f.booking.id}/payment/received`)).set(bearer(f.h));
    await createTask(f.c);
    await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Pending P', phone: '9841999999', password: 'Passw0rd1' });
    const r = await request(app).get(api('/admin/dashboard')).set(bearer(admin));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ openTasks: 1, openComplaints: 0, pendingVerifications: 0, bookingsThisWeek: 1, commissionTotal: 60, paidPayments: 1, currency: 'NPR' });
    expect(r.body.data.users).toMatchObject({ customers: 2, helpers: 1, admins: 1, suspended: 0 });
  });

  test('search by name/phone, filter by role/status, pagination; admin sees phone and helper profile', async () => {
    const admin = await makeAdmin();
    const a = await registerUser('customer', { name: 'Sita Rai' }); await registerUser('helper', { name: 'Ram Thapa' }); await registerUser('customer', { name: 'Gita Rai' });
    const byName = await request(app).get(api('/admin/users?q=rai')).set(bearer(admin));
    expect(byName.body.meta.total).toBe(2);
    expect(byName.body.data[0].phone).toBeDefined();
    expect((await request(app).get(api(`/admin/users?q=${a.phone.slice(-6)}`)).set(bearer(admin))).body.data.map((u) => u.id)).toEqual([a.id]);
    const helpers = await request(app).get(api('/admin/users?role=helper')).set(bearer(admin));
    expect(helpers.body.data).toHaveLength(1);
    expect(helpers.body.data[0].helperProfile.badges).toBeDefined();
    expect((await request(app).get(api('/admin/users?role=customer&limit=1&page=2')).set(bearer(admin))).body.meta).toMatchObject({ page: 2, limit: 1, total: 2, pages: 2 });
    expect((await request(app).get(api('/admin/users?q=%5B.*')).set(bearer(admin))).status).toBe(200); // regex characters are escaped
    expect((await request(app).get(api('/admin/users?role=king')).set(bearer(admin))).status).toBe(400);
    const one = await request(app).get(api(`/admin/users/${a.id}`)).set(bearer(admin));
    expect(one.body.data.user.phone).toBe(a.phone);
    expect((await request(app).get(api('/admin/users/000000000000000000000000')).set(bearer(admin))).status).toBe(404);
  });

  test('suspend blocks login and tokens, revokes refresh tokens, is idempotent; reactivate restores', async () => {
    const admin = await makeAdmin(); const u = await registerUser('customer');
    expect((await request(app).patch(api(`/admin/users/${u.id}/suspend`)).set(bearer(admin)).send({ reason: 'Fraud report' })).body.data.user.status).toBe('suspended');
    expect((await request(app).patch(api(`/admin/users/${u.id}/suspend`)).set(bearer(admin)).send({})).status).toBe(200);
    expect((await User.findById(u.id)).suspendedReason).toBe('Fraud report');
    const login = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password });
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');
    expect((await request(app).get(api('/users/me')).set(bearer(u))).status).toBe(403);
    expect((await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh })).status).toBe(401); // sessions were revoked
    expect((await request(app).patch(api(`/admin/users/${u.id}/reactivate`)).set(bearer(admin))).body.data.user.status).toBe('active');
    expect((await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password })).status).toBe(200);
    expect((await request(app).patch(api(`/admin/users/${u.id}/reactivate`)).set(bearer(admin))).status).toBe(200);
  });

  test('cannot suspend admins or yourself; a suspended helper cannot send proposals', async () => {
    const admin = await makeAdmin(); const admin2 = await makeAdmin(); const c = await registerUser('customer'); const h = await makeHelper();
    expect((await request(app).patch(api(`/admin/users/${admin.id}/suspend`)).set(bearer(admin)).send({})).status).toBe(400);
    expect((await request(app).patch(api(`/admin/users/${admin2.id}/suspend`)).set(bearer(admin)).send({})).status).toBe(403);
    const t = await createTask(c);
    await request(app).patch(api(`/admin/users/${h.id}/suspend`)).set(bearer(admin)).send({});
    expect((await propose(h, t.id)).status).toBe(403);
    const pending = await User.create({ role: 'customer', name: 'P', phone: '+9779800009999', passwordHash: 'x', status: 'pending_otp' });
    expect((await request(app).patch(api(`/admin/users/${pending.id}/suspend`)).set(bearer(admin)).send({})).body.error.code).toBe('INVALID_STATE');
  });
});

describe('complaints (FR-ADM-03)', () => {
  async function disputed() {
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await request(app).post(api(`/bookings/${f.booking.id}/report-problem`)).set(bearer(f.c)).send({ reason: 'Not done properly' });
    return { ...f, complaint: await Complaint.findOne({ booking: f.booking.id }) };
  }

  test('list with filters; in_review then resolved needs a resolution; reporter notified; closed is final', async () => {
    const admin = await makeAdmin(); const f = await disputed();
    await request(app).post(api('/complaints')).set(bearer(f.h)).send({ subjectUserId: f.c.id, reason: 'Rude customer' });
    const all = await request(app).get(api('/admin/complaints')).set(bearer(admin));
    expect(all.body.meta.total).toBe(2);
    expect(all.body.data.find((c) => c.source === 'problem_after_completion').reporter).toMatchObject({ id: f.c.id, name: f.c.user.name });
    expect((await request(app).get(api('/admin/complaints?source=user_report')).set(bearer(admin))).body.data).toHaveLength(1);
    expect((await request(app).get(api('/admin/complaints?status=resolved')).set(bearer(admin))).body.data).toHaveLength(0);

    const url = api(`/admin/complaints/${f.complaint.id}`);
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'in_review' })).body.data.status).toBe('in_review');
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'resolved' })).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'open', resolution: 'x' })).status).toBe(400);
    const done = await request(app).patch(url).set(bearer(admin)).send({ status: 'dismissed', resolution: 'No evidence of a problem' });
    expect(done.body.data).toMatchObject({ status: 'dismissed', resolution: 'No evidence of a problem', resolvedBy: admin.id });
    expect(done.body.data.resolvedAt).toBeTruthy();
    expect(await Notification.countDocuments({ user: f.c.id, type: 'complaint_update', 'data.status': 'dismissed' })).toBe(1);
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'resolved', resolution: 'Changed my mind' })).body.error.code).toBe('INVALID_STATE');
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'dismissed', resolution: 'No evidence of a problem' })).status).toBe(200);
  });

  test('resolving with bookingOutcome=confirm settles the disputed booking (completedTasks +1, task completed)', async () => {
    const admin = await makeAdmin(); const f = await disputed();
    const r = await request(app).patch(api(`/admin/complaints/${f.complaint.id}`)).set(bearer(admin)).send({ status: 'resolved', resolution: 'Work was done', bookingOutcome: 'confirm' });
    expect(r.status).toBe(200);
    const b = await Booking.findById(f.booking.id);
    expect(b.status).toBe('confirmed');
    expect(b.statusHistory[b.statusHistory.length - 1].by).toBe('admin');
    expect((await HelperProfile.findOne({ user: f.h.id })).completedTasks).toBe(1);
    expect((await Task.findById(f.task.id)).status).toBe('completed');
  });

  test('bookingOutcome=cancel cancels the booking and voids the payment; invalid combos rejected', async () => {
    const admin = await makeAdmin(); const f = await disputed();
    const url = api(`/admin/complaints/${f.complaint.id}`);
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'in_review', bookingOutcome: 'cancel' })).status).toBe(400);
    expect((await request(app).patch(url).set(bearer(admin)).send({ status: 'resolved', resolution: 'Refund offline', bookingOutcome: 'cancel' })).status).toBe(200);
    expect((await Booking.findById(f.booking.id)).status).toBe('cancelled');
    expect((await Payment.findOne({ booking: f.booking.id })).status).toBe('void');
    expect((await Task.findById(f.task.id)).status).toBe('cancelled');
    const g = await bookedFlow();
    const own = await request(app).post(api('/complaints')).set(bearer(g.c)).send({ bookingId: g.booking.id, reason: 'Late helper' });
    const fail = await request(app).patch(api(`/admin/complaints/${own.body.data.id}`)).set(bearer(admin)).send({ status: 'resolved', resolution: 'Noted', bookingOutcome: 'confirm' });
    expect(fail.body.error.code).toBe('INVALID_STATE'); // booking is not disputed
    expect((await request(app).patch(api('/admin/complaints/000000000000000000000000')).set(bearer(admin)).send({ status: 'in_review' })).status).toBe(404);
  });

  test('late-cancellation complaints appear in the queue for admins', async () => {
    const admin = await makeAdmin(); const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in']);
    await request(app).post(api(`/bookings/${f.booking.id}/cancel`)).set(bearer(f.c)).send({ reason: 'Plans changed' });
    const q = await request(app).get(api('/admin/complaints?source=late_cancellation')).set(bearer(admin));
    expect(q.body.data).toHaveLength(1);
  });
});

describe('read-only browsers (FR-ADM-04)', () => {
  test('tasks, proposals, bookings and payments with filters, pagination and full contact data', async () => {
    const admin = await makeAdmin(); const f = await bookedFlow(); const t2 = await createTask(f.c, { category: 'transport' });
    const tasks = await request(app).get(api('/admin/tasks')).set(bearer(admin));
    expect(tasks.body.meta.total).toBe(2);
    expect(tasks.body.data[0].address).toBe('Pulchowk, house 12');
    expect(tasks.body.data[0].customer.phone).toBe(f.c.phone);
    expect((await request(app).get(api('/admin/tasks?status=booked')).set(bearer(admin))).body.data.map((t) => t.id)).toEqual([f.task.id]);
    expect((await request(app).get(api('/admin/tasks?category=transport&limit=1')).set(bearer(admin))).body.data[0].id).toBe(t2.id);
    expect((await request(app).get(api(`/admin/tasks?customer=${f.c.id}`)).set(bearer(admin))).body.meta.total).toBe(2);
    const props = await request(app).get(api(`/admin/proposals?task=${f.task.id}&status=accepted`)).set(bearer(admin));
    expect(props.body.data).toHaveLength(1);
    expect(props.body.data[0].helper.phone).toBe(f.h.phone);
    const bookings = await request(app).get(api('/admin/bookings?status=accepted')).set(bearer(admin));
    expect(bookings.body.data[0]).toMatchObject({ agreedPrice: 600, payment: { status: 'pending', commissionAmount: 60 } });
    expect(bookings.body.data[0].task.address).toBeDefined();
    const pays = await request(app).get(api('/admin/payments?status=pending&method=cash')).set(bearer(admin));
    expect(pays.body.data[0]).toMatchObject({ agreedPrice: 600, customer: { id: f.c.id }, helper: { id: f.h.id } });
    expect((await request(app).get(api('/admin/payments?status=bogus')).set(bearer(admin))).status).toBe(400);
    expect((await request(app).post(api('/admin/tasks')).set(bearer(admin)).send({})).status).toBe(404); // read-only: no write routes
  });
});

describe('settings (FR-ADM-05, BR-03)', () => {
  test('get defaults; patch valid values; later bookings use the new commission and tasks the new expiry', async () => {
    const admin = await makeAdmin();
    expect((await request(app).get(api('/admin/settings')).set(bearer(admin))).body.data).toMatchObject({ commissionRate: 0.1, proposalLimit: 10, taskExpiryDays: 7 });
    const r = await request(app).patch(api('/admin/settings')).set(bearer(admin)).send({ commissionRate: 0.15, proposalLimit: 2, taskExpiryDays: 3 });
    expect(r.body.data).toMatchObject({ commissionRate: 0.15, proposalLimit: 2, taskExpiryDays: 3 });
    const f = await bookedFlow({}, 600);
    expect(f.booking.payment).toMatchObject({ commissionRate: 0.15, commissionAmount: 90, helperPayout: 510 });
    const doc = await Task.findById(f.task.id).lean();
    expect(Math.round((doc.expiresAt - doc.createdAt) / 86400000)).toBe(3);
    expect((await request(app).get(api('/meta/config'))).body.data.settings).toMatchObject({ commissionRate: 0.15, proposalLimit: 2, taskExpiryDays: 3 });
    await request(app).patch(api('/admin/settings')).set(bearer(admin)).send({ commissionRate: 0.1 });
    expect((await Payment.findOne({ booking: f.booking.id })).commissionRate).toBe(0.15); // snapshot unchanged
  });

  test.each([
    [{ commissionRate: 0.09 }], [{ commissionRate: 0.16 }], [{ commissionRate: 0 }], [{ commissionRate: 1 }], [{ commissionRate: '0.12' }], [{ commissionRate: -0.1 }],
    [{ proposalLimit: 0 }], [{ proposalLimit: 51 }], [{ proposalLimit: 2.5 }], [{ taskExpiryDays: 0 }], [{ taskExpiryDays: 31 }], [{}], [{ commissionRate: 0.12, proposalLimit: 99 }],
  ])('rejects %j and changes nothing', async (body) => {
    const admin = await makeAdmin();
    const r = await request(app).patch(api('/admin/settings')).set(bearer(admin)).send(body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect((await request(app).get(api('/admin/settings')).set(bearer(admin))).body.data.commissionRate).toBe(0.1);
  });

  test.each([[0.1], [0.125], [0.15]])('accepts boundary rate %s', async (rate) => {
    const admin = await makeAdmin();
    expect((await request(app).patch(api('/admin/settings')).set(bearer(admin)).send({ commissionRate: rate })).body.data.commissionRate).toBe(rate);
    await setSettings({ commissionRate: 0.1 });
  });
});

describe('private reviews and activity', () => {
  test('private helper ratings are visible only to admin', async () => {
    const admin = await makeAdmin(); const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await request(app).post(api(`/bookings/${f.booking.id}/rate-customer`)).set(bearer(f.h)).send({ rating: 2, comment: 'Late to answer' });
    await request(app).post(api(`/bookings/${f.booking.id}/review`)).set(bearer(f.c)).send({ rating: 5 });
    const r = await request(app).get(api('/admin/reviews/private')).set(bearer(admin));
    expect(r.body.meta.total).toBe(1);
    expect(r.body.data[0]).toMatchObject({ rating: 2, comment: 'Late to answer', helper: { id: f.h.id }, customer: { id: f.c.id }, booking: f.booking.id });
    expect(await Review.countDocuments()).toBe(2);
    for (const u of [f.c, f.h]) expect((await request(app).get(api('/admin/reviews/private')).set(bearer(u))).status).toBe(403);
  });

  test('activity feed merges events newest-first with pagination', async () => {
    const admin = await makeAdmin(); const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in']);
    await request(app).post(api(`/bookings/${f.booking.id}/payment/received`)).set(bearer(f.h));
    const r = await request(app).get(api('/admin/activity?limit=5')).set(bearer(admin));
    expect(r.body.data).toHaveLength(5);
    expect(r.body.meta.limit).toBe(5);
    const times = r.body.data.map((e) => new Date(e.at).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    const types = new Set((await request(app).get(api('/admin/activity?limit=50')).set(bearer(admin))).body.data.map((e) => e.type));
    ['user_registered', 'task_created', 'proposal_sent', 'booking_created', 'payment_paid'].forEach((t) => expect(types.has(t)).toBe(true));
    expect((await request(app).get(api('/admin/activity?limit=2&page=2')).set(bearer(admin))).body.data).toHaveLength(2);
  });
});
