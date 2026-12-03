const { app, request, registerUser, makeHelper, makeAdmin, createTask, propose, bearer, setSettings, clearDb } = require('./helpers/factory');
const { Notification, Task, Proposal, Booking, Payment } = require('../src/models');
const jobs = require('../src/services/jobsService');
const privacy = require('../src/services/privacyService');
const serializers = require('../src/utils/serializers');

const api = (p) => `/api/v1${p}`;
const accept = (user, id) => request(app).post(api(`/proposals/${id}/accept`)).set(bearer(user));
beforeEach(clearDb);
afterEach(() => setSettings({ commissionRate: 0.1 }));

async function setup(n = 3, taskOverrides = {}) {
  const c = await registerUser('customer');
  const helpers = [];
  for (let i = 0; i < n; i += 1) helpers.push(await makeHelper({ name: `Helper ${i}` }));
  const task = await createTask(c, taskOverrides);
  const proposals = [];
  for (const [i, h] of helpers.entries()) proposals.push((await propose(h, task.id, { price: 600 + i * 10 })).body.data);
  return { c, helpers, task, proposals };
}

describe('accept proposal (BR-01, FR-PRO-10)', () => {
  test('task booked, accepted proposal marked, others declined and notified, booking + pending payment created', async () => {
    const { c, helpers, task, proposals } = await setup();
    const r = await accept(c, proposals[1].id);
    expect(r.status).toBe(200);
    const b = r.body.data.booking;
    expect(b).toMatchObject({ status: 'accepted', agreedPrice: 610, proposal: proposals[1].id });
    expect(b.helper.id).toBe(helpers[1].id);
    expect(b.statusHistory).toHaveLength(1);
    expect(b.payment).toMatchObject({ status: 'pending', agreedPrice: 610, method: 'cash', commissionRate: 0.1, commissionAmount: 61, helperPayout: 549 });
    expect(b.payment.receiptNumber).toMatch(/^SHY-\d{8}-[0-9A-F]{4}$/);

    const t = await Task.findById(task.id);
    expect(t.status).toBe('booked');
    expect(String(t.acceptedProposal)).toBe(proposals[1].id);
    const statuses = (await Proposal.find({ task: task.id }).sort({ price: 1 })).map((p) => p.status);
    expect(statuses).toEqual(['declined', 'accepted', 'declined']);
    expect(await Notification.countDocuments({ user: helpers[1].id, type: 'proposal_accepted' })).toBe(1);
    expect(await Notification.countDocuments({ user: { $in: [helpers[0].id, helpers[2].id] }, type: 'proposal_declined' })).toBe(2);
    expect(await Booking.countDocuments({ task: task.id })).toBe(1);
    expect(await Payment.countDocuments()).toBe(1);
  });

  test('concurrent accepts of different proposals: exactly one wins, others get 409, one booking exists', async () => {
    const { c, task, proposals } = await setup(5);
    const results = await Promise.all(proposals.map((p) => accept(c, p.id)));
    const wins = results.filter((r) => r.status === 200);
    expect(wins).toHaveLength(1);
    results.filter((r) => r.status !== 200).forEach((r) => expect(r.status).toBe(409));
    expect(await Booking.countDocuments({ task: task.id })).toBe(1);
    expect(await Payment.countDocuments()).toBe(1);
    expect(await Proposal.countDocuments({ task: task.id, status: 'accepted' })).toBe(1);
    expect(await Proposal.countDocuments({ task: task.id, status: 'declined' })).toBe(4);
    expect((await Task.findById(task.id)).status).toBe('booked');
  });

  test('accepting the same proposal twice is idempotent (one booking)', async () => {
    const { c, proposals } = await setup(2);
    const first = await accept(c, proposals[0].id);
    const second = await accept(c, proposals[0].id);
    expect(second.status).toBe(200);
    expect(second.body.data.idempotent).toBe(true);
    expect(second.body.data.booking.id).toBe(first.body.data.booking.id);
    expect(await Booking.countDocuments()).toBe(1);
  });

  test('a second, different proposal cannot be accepted after booking (TASK_NOT_OPEN / INVALID_STATE)', async () => {
    const { c, proposals } = await setup(2);
    await accept(c, proposals[0].id);
    const r = await accept(c, proposals[1].id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INVALID_STATE'); // it was declined by the first accept
  });

  test('withdrawn and declined proposals cannot be accepted; other customers get 404; helpers get 403', async () => {
    const { c, helpers, proposals } = await setup(3);
    const other = await registerUser('customer');
    await request(app).post(api(`/proposals/${proposals[0].id}/withdraw`)).set(bearer(helpers[0]));
    await request(app).post(api(`/proposals/${proposals[1].id}/decline`)).set(bearer(c));
    expect((await accept(c, proposals[0].id)).body.error.code).toBe('INVALID_STATE');
    expect((await accept(c, proposals[1].id)).body.error.code).toBe('INVALID_STATE');
    expect((await accept(other, proposals[2].id)).status).toBe(404);
    expect((await accept(helpers[2], proposals[2].id)).status).toBe(403);
    expect(await Booking.countDocuments()).toBe(0);
  });

  test('shortlisted proposals can be accepted; suspended or blocked helper is refused', async () => {
    const { c, helpers, proposals } = await setup(2);
    await request(app).post(api(`/proposals/${proposals[0].id}/shortlist`)).set(bearer(c));
    await request(app).post(api(`/users/${helpers[1].id}/block`)).set(bearer(c));
    expect((await accept(c, proposals[1].id)).body.error.code).toBe('HELPER_UNAVAILABLE');
    expect((await Task.findById(proposals[1].task)).status).toBe('open'); // nothing was changed
    expect((await accept(c, proposals[0].id)).status).toBe(200);
  });

  test('a task whose start time has passed cannot be accepted and stays unchanged', async () => {
    const { c, task, proposals } = await setup(1);
    await Task.updateOne({ _id: task.id }, { scheduledAt: new Date(Date.now() - 1000) });
    const r = await accept(c, proposals[0].id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('TASK_NOT_OPEN');
    expect(await Booking.countDocuments()).toBe(0);
    expect((await Proposal.findById(proposals[0].id)).status).toBe('sent');
  });

  test('failure while creating the booking rolls everything back', async () => {
    const { c, task, proposals } = await setup(3);
    const spy = jest.spyOn(Payment, 'create').mockRejectedValueOnce(new Error('boom'));
    const r = await accept(c, proposals[0].id);
    spy.mockRestore();
    expect(r.status).toBe(500);
    expect((await Task.findById(task.id)).status).toBe('open');
    expect((await Proposal.find({ task: task.id })).map((p) => p.status)).toEqual(['sent', 'sent', 'sent']);
    expect(await Booking.countDocuments()).toBe(0);
    expect((await accept(c, proposals[0].id)).status).toBe(200); // retry works
  });
});

describe('commission snapshot (BR-02/03/04)', () => {
  test.each([[0.1, 60, 540], [0.15, 90, 510], [0.12, 72, 528]])('600 at %s -> %i / %i', async (rate, commission, payout) => {
    await setSettings({ commissionRate: rate });
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const p = (await propose(h, t.id, { price: 600 })).body.data;
    const b = (await accept(c, p.id)).body.data.booking;
    expect(b.payment).toMatchObject({ agreedPrice: 600, commissionRate: rate, commissionAmount: commission, helperPayout: payout });
  });

  test('later rate changes do not alter an existing payment; client price is ignored', async () => {
    const { c, proposals } = await setup(1);
    const b = (await accept(c, proposals[0].id)).body.data.booking;
    await setSettings({ commissionRate: 0.15 });
    expect((await Payment.findOne({ booking: b.id })).commissionRate).toBe(0.1);
    expect((await Booking.findById(b.id)).agreedPrice).toBe(600);
  });
});

describe('recurring occurrences (FR-EXE-07)', () => {
  test('weekly task over 3 weeks creates 4 occurrences at the right dates', async () => {
    const start = new Date(Date.now() + 2 * 86400000);
    const { c, proposals } = await setup(1, { scheduledAt: start.toISOString(), scheduleType: 'recurring', recurrence: { frequency: 'weekly', endDate: new Date(start.getTime() + 21.5 * 86400000).toISOString() } });
    const b = (await accept(c, proposals[0].id)).body.data.booking;
    expect(b.occurrences).toHaveLength(4);
    expect(new Date(b.occurrences[1].date) - new Date(b.occurrences[0].date)).toBe(7 * 86400000);
    expect(b.occurrences.every((o) => o.status === 'accepted')).toBe(true);
  });

  test('occurrences are capped at 52', async () => {
    const start = new Date(Date.now() + 2 * 86400000);
    const { c, proposals } = await setup(1, { scheduledAt: start.toISOString(), scheduleType: 'recurring', recurrence: { frequency: 'daily', endDate: new Date(start.getTime() + 200 * 86400000).toISOString() } });
    expect((await accept(c, proposals[0].id)).body.data.booking.occurrences).toHaveLength(52);
  });
});

describe('privacy serializer (NFR-PRI-02)', () => {
  test('address and phone hidden before a booking, visible to the booked parties only', async () => {
    const { c, helpers, task, proposals } = await setup(2);
    const [winner, loser] = helpers;
    const admin = await makeAdmin();
    // before booking
    let v = await request(app).get(api(`/tasks/${task.id}`)).set(bearer(winner));
    expect(v.body.data.address).toBeUndefined();
    let list = await request(app).get(api(`/tasks/${task.id}/proposals`)).set(bearer(c));
    list.body.data.forEach((p) => expect(p.helper.phone).toBeUndefined());
    expect((await request(app).get(api(`/users/${c.id}/public`)).set(bearer(winner))).body.data.phone).toBeUndefined();
    expect(JSON.stringify((await request(app).get(api('/proposals/mine')).set(bearer(winner))).body)).not.toContain('Pulchowk');

    await accept(c, proposals[0].id);

    v = await request(app).get(api(`/tasks/${task.id}`)).set(bearer(winner));
    expect(v.body.data.address).toBe('Pulchowk, house 12');
    expect(v.body.data.bookingId).toBeTruthy();
    expect((await request(app).get(api(`/users/${c.id}/public`)).set(bearer(winner))).body.data.phone).toBe(c.phone);
    expect((await request(app).get(api(`/users/${winner.id}/public`)).set(bearer(c))).body.data.phone).toBe(winner.phone);
    // the losing helper never gets contact details
    expect((await request(app).get(api(`/tasks/${task.id}`)).set(bearer(loser))).status).toBe(200); // has a (declined) proposal
    expect((await request(app).get(api(`/tasks/${task.id}`)).set(bearer(loser))).body.data.address).toBeUndefined();
    expect((await request(app).get(api(`/users/${c.id}/public`)).set(bearer(loser))).body.data.phone).toBeUndefined();
    expect((await request(app).get(api(`/users/${loser.id}/public`)).set(bearer(c))).body.data.phone).toBeUndefined();
    expect((await request(app).get(api(`/tasks/${task.id}`)).set(bearer(admin))).body.data.address).toBe('Pulchowk, house 12');
  });

  test('serializer unit: cancelled bookings hide contact again; admin and self always see', async () => {
    const { c, helpers, task, proposals } = await setup(1);
    const b = (await accept(c, proposals[0].id)).body.data.booking;
    const helperActor = { id: helpers[0].id, role: 'helper' };
    const taskDoc = await Task.findById(task.id).lean();
    let ctx = await privacy.context(helperActor);
    expect(serializers.task(taskDoc, ctx).address).toBe('Pulchowk, house 12');
    await Booking.updateOne({ _id: b.id }, { status: 'cancelled' });
    ctx = await privacy.context(helperActor);
    expect(serializers.task(taskDoc, ctx).address).toBeUndefined();
    expect(serializers.user({ _id: c.id, role: 'customer', name: 'x', phone: '+9779800000001' }, ctx).phone).toBeUndefined();
    const self = await privacy.context({ id: c.id, role: 'customer' });
    expect(serializers.task(taskDoc, self).address).toBe('Pulchowk, house 12');
    expect(serializers.user({ _id: c.id, role: 'customer', name: 'x', phone: '+9779800000001' }, self).phone).toBe('+9779800000001');
  });
});

describe('task expiry job (FR-TSK-05/06)', () => {
  test('expires tasks past start time or past expiry, declines proposals, notifies the customer; booked untouched', async () => {
    const c = await registerUser('customer'); const h = await makeHelper(); const h2 = await makeHelper();
    const [started, old, fresh, booked] = [await createTask(c), await createTask(c), await createTask(c), await createTask(c)];
    await propose(h, started.id); await propose(h, old.id); await propose(h, fresh.id);
    const pb = (await propose(h2, booked.id)).body.data;
    await accept(c, pb.id);
    await Task.updateOne({ _id: started.id }, { scheduledAt: new Date(Date.now() - 60000) });
    await Task.updateOne({ _id: old.id }, { expiresAt: new Date(Date.now() - 60000) });
    await Task.updateOne({ _id: booked.id }, { scheduledAt: new Date(Date.now() - 60000) });

    expect(await jobs.expireTasks()).toBe(2);
    const st = Object.fromEntries((await Task.find()).map((t) => [String(t._id), t.status]));
    expect(st).toEqual({ [started.id]: 'expired', [old.id]: 'expired', [fresh.id]: 'open', [booked.id]: 'booked' });
    expect(await Proposal.countDocuments({ task: { $in: [started.id, old.id] }, status: 'declined' })).toBe(2);
    expect((await Proposal.findOne({ task: fresh.id })).status).toBe('sent');
    expect(await Notification.countDocuments({ user: c.id, type: 'task_expired' })).toBe(2);
    expect(await jobs.expireTasks()).toBe(0); // idempotent
  });

  test('expiry time follows the 7-day default from Settings', async () => {
    const c = await registerUser('customer');
    const t = await createTask(c);
    const doc = await Task.findById(t.id).lean();
    expect(Math.round((doc.expiresAt - doc.createdAt) / 86400000)).toBe(7);
    await setSettings({ taskExpiryDays: 3 });
    const t2 = await createTask(c);
    const d2 = await Task.findById(t2.id).lean();
    expect(Math.round((d2.expiresAt - d2.createdAt) / 86400000)).toBe(3);
    await setSettings({ taskExpiryDays: 7 });
  });
});
