const { app, request, registerUser, makeAdmin, makeHelper, createTask, propose, bearer, bookedFlow, walkTo, clearDb } = require('./helpers/factory');
const { Message, Notification, Complaint, VerificationItem } = require('../src/models');
const { NOTIFICATION_TYPES } = require('../src/config/constants');

const api = (p) => `/api/v1${p}`;
beforeEach(clearDb);
const say = (u, taskId, body) => request(app).post(api(`/tasks/${taskId}/messages`)).set(bearer(u)).send(body);

async function thread() {
  const c = await registerUser('customer', { name: 'Hari Shrestha' });
  const h = await makeHelper({ name: 'Maya Gurung' });
  const task = await createTask(c);
  const p = (await propose(h, task.id)).body.data;
  return { c, h, task, p };
}

describe('messages (FR-COM-01, FR-PRO-08)', () => {
  test('customer and proposing helper can chat before booking; messages stored, notified, ordered newest first', async () => {
    const { c, h, task } = await thread();
    const m1 = await say(c, task.id, { to: h.id, text: 'Can you come at 9?' });
    expect(m1.status).toBe(201);
    expect(m1.body.data).toMatchObject({ task: task.id, sender: c.id, receiver: h.id, text: 'Can you come at 9?', booking: null, readAt: null });
    const m2 = await say(h, task.id, { text: 'Yes, 9 works' }); // helper may omit "to"
    expect(m2.body.data).toMatchObject({ sender: h.id, receiver: c.id });
    expect(await Notification.countDocuments({ user: h.id, type: 'message' })).toBe(1);
    const l = await request(app).get(api(`/tasks/${task.id}/messages?with=${h.id}`)).set(bearer(c));
    expect(l.body.data.map((m) => m.text)).toEqual(['Yes, 9 works', 'Can you come at 9?']);
    expect(l.body.meta).toMatchObject({ page: 1, limit: 20, total: 2 });
    const p2 = await request(app).get(api(`/tasks/${task.id}/messages?with=${c.id}&limit=1&page=2`)).set(bearer(h));
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.meta.pages).toBe(2);
  });

  test('participation rules: strangers, other helpers, missing recipient, self, validation', async () => {
    const { c, h, task } = await thread();
    const noProposal = await makeHelper(); const otherCustomer = await registerUser('customer');
    expect((await say(noProposal, task.id, { text: 'hi there' })).body.error.code).toBe('NOT_PARTICIPANT');
    expect((await say(otherCustomer, task.id, { to: h.id, text: 'hi' })).body.error.code).toBe('NOT_PARTICIPANT');
    expect((await say(c, task.id, { to: noProposal.id, text: 'hi' })).body.error.code).toBe('NOT_PARTICIPANT');
    expect((await say(h, task.id, { to: noProposal.id, text: 'hi' })).status).toBe(403);
    expect((await say(c, task.id, { text: 'to whom?' })).body.error.code).toBe('RECIPIENT_REQUIRED');
    expect((await say(c, task.id, { to: c.id, text: 'me' })).status).toBe(400);
    expect((await say(c, task.id, { to: h.id, text: '' })).status).toBe(400);
    expect((await say(c, task.id, { to: h.id, text: 'x'.repeat(1001) })).status).toBe(400);
    expect((await say(c, '000000000000000000000000', { to: h.id, text: 'hi' })).status).toBe(404);
    expect((await request(app).get(api(`/tasks/${task.id}/messages?with=${noProposal.id}`)).set(bearer(c))).status).toBe(403);
    expect((await request(app).get(api(`/tasks/${task.id}/messages?with=${c.id}`)).set(bearer(noProposal))).status).toBe(403);
    expect((await request(app).get(api(`/tasks/${task.id}/messages`)).set(bearer(c))).status).toBe(400);
    expect((await say(await makeAdmin(), task.id, { text: 'admin' })).status).toBe(403);
    expect((await request(app).post(api(`/tasks/${task.id}/messages`)).send({ text: 'x' })).status).toBe(401);
  });

  test('blocked users cannot message in either direction; history stays readable; inbox hides the thread', async () => {
    const { c, h, task } = await thread();
    await say(c, task.id, { to: h.id, text: 'before block' });
    await request(app).post(api(`/users/${h.id}/block`)).set(bearer(c));
    const a = await say(c, task.id, { to: h.id, text: 'after block' });
    expect(a.status).toBe(403);
    expect(a.body.error.code).toBe('BLOCKED');
    expect((await say(h, task.id, { text: 'hello?' })).body.error.code).toBe('BLOCKED');
    expect(await Message.countDocuments()).toBe(1);
    expect((await request(app).get(api(`/tasks/${task.id}/messages?with=${h.id}`)).set(bearer(c))).body.data).toHaveLength(1);
    expect((await request(app).get(api('/conversations')).set(bearer(c))).body.data).toHaveLength(0);
    expect((await request(app).get(api('/conversations')).set(bearer(h))).body.data).toHaveLength(0);
    await request(app).delete(api(`/users/${h.id}/block`)).set(bearer(c));
    expect((await say(c, task.id, { to: h.id, text: 'unblocked' })).status).toBe(201);
  });

  test('closed proposals: declined/withdrawn threads are read-only; accepted helper can chat after booking, losers cannot', async () => {
    const { c, h, task, p } = await thread();
    const h2 = await makeHelper(); const h3 = await makeHelper();
    const p2 = (await propose(h2, task.id)).body.data; await propose(h3, task.id);
    await say(h2, task.id, { text: 'offer details' });
    await request(app).post(api(`/proposals/${p2.id}/withdraw`)).set(bearer(h2));
    expect((await say(h2, task.id, { text: 'still there?' })).body.error.code).toBe('CONVERSATION_CLOSED');
    expect((await request(app).get(api(`/tasks/${task.id}/messages?with=${c.id}`)).set(bearer(h2))).body.data).toHaveLength(1);
    await request(app).post(api(`/proposals/${p.id}/accept`)).set(bearer(c));
    const after = await say(c, task.id, { to: h.id, text: 'See you tomorrow' });
    expect(after.status).toBe(201);
    expect(after.body.data.booking).toBeTruthy();
    expect((await say(c, task.id, { to: h3.id, text: 'sorry' })).body.error.code).toBe('CONVERSATION_CLOSED');
  });

  test('read marking and conversations inbox with unread counts, paging, privacy', async () => {
    const { c, h, task } = await thread();
    const h2 = await makeHelper();
    await propose(h2, task.id);
    await say(c, task.id, { to: h.id, text: 'one' });
    await say(c, task.id, { to: h.id, text: 'two' });
    await say(c, task.id, { to: h2.id, text: 'hello second' });
    const inboxH = await request(app).get(api('/conversations')).set(bearer(h));
    expect(inboxH.body.data).toHaveLength(1);
    expect(inboxH.body.data[0]).toMatchObject({ taskId: task.id, unreadCount: 2, lastMessage: { text: 'two' } });
    expect(inboxH.body.data[0].with).toMatchObject({ id: c.id, name: 'Hari Shrestha' });
    expect(inboxH.body.data[0].with.phone).toBeUndefined();
    expect(inboxH.body.data[0].task).toMatchObject({ id: task.id, title: 'Errands' });
    const inboxC = await request(app).get(api('/conversations?limit=1')).set(bearer(c));
    expect(inboxC.body.meta).toMatchObject({ total: 2, pages: 2 });
    expect(inboxC.body.data[0].lastMessage.text).toBe('hello second');
    expect((await request(app).get(api('/conversations?limit=1&page=2')).set(bearer(c))).body.data[0].with.id).toBe(h.id);
    const read = await request(app).post(api('/messages/read')).set(bearer(h)).send({ taskId: task.id, with: c.id });
    expect(read.body.data.updated).toBe(2);
    expect((await request(app).post(api('/messages/read')).set(bearer(h)).send({ taskId: task.id, with: c.id })).body.data.updated).toBe(0);
    expect((await request(app).get(api('/conversations')).set(bearer(h))).body.data[0].unreadCount).toBe(0);
    expect((await request(app).get(api(`/tasks/${task.id}/messages?with=${c.id}`)).set(bearer(h))).body.data[0].readAt).toBeTruthy();
    expect((await request(app).post(api('/messages/read')).set(bearer(h)).send({ taskId: task.id })).status).toBe(400);
  });
});

describe('notifications (FR-COM-03)', () => {
  test('list, unread filter, count, mark one, mark all, ownership', async () => {
    const { c, h, task } = await thread();
    await say(h, task.id, { text: 'a' }); await say(h, task.id, { text: 'b' });
    const count = await request(app).get(api('/notifications/unread-count')).set(bearer(c));
    expect(count.body.data.count).toBe(3); // proposal + 2 messages
    const list = await request(app).get(api('/notifications?limit=2')).set(bearer(c));
    expect(list.body.meta).toMatchObject({ total: 3, pages: 2 });
    expect(list.body.data[0]).toMatchObject({ type: 'message', title: h.user.name, readAt: null });
    const id = list.body.data[0].id;
    expect((await request(app).post(api(`/notifications/${id}/read`)).set(bearer(c))).body.data.readAt).toBeTruthy();
    expect((await request(app).post(api(`/notifications/${id}/read`)).set(bearer(h))).status).toBe(404);
    expect((await request(app).get(api('/notifications?unread=true')).set(bearer(c))).body.meta.total).toBe(2);
    expect((await request(app).get(api('/notifications?unread=false')).set(bearer(c))).body.meta.total).toBe(3);
    expect((await request(app).post(api('/notifications/read-all')).set(bearer(c))).body.data.updated).toBe(2);
    expect((await request(app).get(api('/notifications/unread-count')).set(bearer(c))).body.data.count).toBe(0);
    expect((await request(app).get(api('/notifications?unread=maybe')).set(bearer(c))).status).toBe(400);
    expect((await request(app).get(api('/notifications'))).status).toBe(401);
  });

  test('every notification type from the spec is produced by a real flow', async () => {
    const admin = await makeAdmin();
    const c = await registerUser('customer'); const h = await makeHelper(); const loser = await makeHelper(); const other = await registerUser('helper');
    const t = await createTask(c); // task_matched
    const p = (await propose(h, t.id, { price: 600 })).body.data; // proposal_received
    const pl = (await propose(loser, t.id)).body.data;
    await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ budget: 900 }); // task_updated
    await say(c, t.id, { to: h.id, text: 'hello' }); // message
    await request(app).post(api(`/proposals/${pl.id}/decline`)).set(bearer(c)); // proposal_declined
    const b = (await request(app).post(api(`/proposals/${p.id}/accept`)).set(bearer(c))).body.data.booking; // proposal_accepted
    await walkTo(h, b.id, ['on_the_way', 'checked_in', 'in_progress', 'completed']); // booking_status + completion_requested
    await request(app).post(api(`/bookings/${b.id}/payment/received`)).set(bearer(h)); // payment_received
    await request(app).post(api(`/bookings/${b.id}/report-problem`)).set(bearer(c)).send({ reason: 'Not satisfied' }); // complaint_update (admin)
    const cp = await Complaint.findOne();
    await request(app).patch(api(`/admin/complaints/${cp.id}`)).set(bearer(admin)).send({ status: 'resolved', resolution: 'Refund agreed offline' }); // complaint_update (reporter)
    const t2 = await createTask(c); await Notification.deleteMany({ type: 'task_expired' });
    await require('../src/models').Task.updateOne({ _id: t2.id }, { expiresAt: new Date(Date.now() - 1000) });
    await require('../src/services/jobsService').expireTasks(); // task_expired
    const item = await VerificationItem.create({ user: other.id, type: 'identity', files: [], status: 'pending' });
    await request(app).post(api(`/admin/verifications/${item.id}/approve`)).set(bearer(admin)); // verification_approved
    const item2 = await VerificationItem.create({ user: other.id, type: 'reference', files: [], status: 'pending' });
    await request(app).post(api(`/admin/verifications/${item2.id}/reject`)).set(bearer(admin)).send({ reason: 'Cannot reach referee' }); // verification_rejected
    const types = new Set((await Notification.find().lean()).map((n) => n.type));
    expect([...types].sort()).toEqual([...NOTIFICATION_TYPES].sort());
  });
});

describe('complaints (FR-CMP-01)', () => {
  test('user reports a problem/user/booking; list mine paginated; admins notified; validation', async () => {
    const f = await bookedFlow(); const admin = await makeAdmin(); const stranger = await registerUser('customer');
    const r = await request(app).post(api('/complaints')).set(bearer(f.c)).send({ bookingId: f.booking.id, reason: 'Helper was rude', details: 'Shouted at my father' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ reason: 'Helper was rude', status: 'open', source: 'user_report', subjectUser: f.h.id, booking: f.booking.id, reporter: f.c.id });
    const direct = await request(app).post(api('/complaints')).set(bearer(f.h)).send({ subjectUserId: f.c.id, reason: 'Abusive messages' });
    expect(direct.status).toBe(201);
    await request(app).post(api('/complaints')).set(bearer(f.c)).send({ reason: 'App problem' });
    expect(await Notification.countDocuments({ user: admin.id, type: 'complaint_update' })).toBe(3);
    const mine = await request(app).get(api('/complaints/mine?limit=2')).set(bearer(f.c));
    expect(mine.body.meta).toMatchObject({ total: 2, pages: 1 });
    expect(mine.body.data[1].subjectUser).toMatchObject({ id: f.h.id });
    expect((await request(app).get(api('/complaints/mine?status=resolved')).set(bearer(f.c))).body.data).toHaveLength(0);
    expect((await request(app).post(api('/complaints')).set(bearer(f.c)).send({ reason: 'x' })).status).toBe(400);
    expect((await request(app).post(api('/complaints')).set(bearer(f.c)).send({ subjectUserId: f.c.id, reason: 'Myself' })).status).toBe(400);
    expect((await request(app).post(api('/complaints')).set(bearer(f.c)).send({ subjectUserId: '000000000000000000000000', reason: 'Ghost' })).status).toBe(404);
    expect((await request(app).post(api('/complaints')).set(bearer(stranger)).send({ bookingId: f.booking.id, reason: 'Not mine' })).status).toBe(404);
    expect((await request(app).post(api('/complaints')).set(bearer(admin)).send({ reason: 'Admin cannot' })).status).toBe(403);
  });
});
