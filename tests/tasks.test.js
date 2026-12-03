const { app, request, registerUser, makeAdmin, makeHelper, createTask, propose, bearer, inDays, giveBadges, clearDb } = require('./helpers/factory');
const { Notification, Task, Proposal } = require('../src/models');
const { nepalDateKey } = require('../src/utils/dates');

const api = (p) => `/api/v1${p}`;

beforeEach(clearDb);

describe('POST /tasks (FR-TSK-01/02)', () => {
  const body = (o = {}) => ({ category: 'errands', description: 'Pick up medicine', scheduledAt: inDays(2), area: 'lalitpur', address: 'Ward 3', budget: 600, ...o });

  test('customer creates an open task; title defaults from category; area canonicalised', async () => {
    const c = await registerUser('customer');
    const r = await request(app).post(api('/tasks')).set(bearer(c)).send(body());
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'open', title: 'Errands', area: 'Lalitpur', budget: 600, proposalCount: 0, address: 'Ward 3', requiredBadges: ['identity'] });
    expect(r.body.data.customer).toBe(c.id);
    expect(new Date(r.body.data.expiresAt) - Date.now()).toBeGreaterThan(6.9 * 86400000);
  });

  test.each([
    ['past date', { scheduledAt: new Date(Date.now() - 1000).toISOString() }],
    ['budget below 50', { budget: 49 }],
    ['non-integer budget', { budget: 99.5 }],
    ['unknown area', { area: 'Pokhara' }],
    ['unknown category', { category: 'plumbing' }],
    ['empty description', { description: '' }],
    ['long description', { description: 'x'.repeat(1001) }],
    ['recurring without recurrence', { scheduleType: 'recurring' }],
    ['recurrence end before start', { scheduleType: 'recurring', recurrence: { frequency: 'weekly', endDate: inDays(1) } }],
    ['missing address', { address: undefined }],
  ])('rejects %s', async (_n, o) => {
    const c = await registerUser('customer');
    const r = await request(app).post(api('/tasks')).set(bearer(c)).send(body(o));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('recurring task keeps recurrence; one-time drops it; client cannot set status/proposalCount', async () => {
    const c = await registerUser('customer');
    const rec = await request(app).post(api('/tasks')).set(bearer(c)).send(body({ scheduleType: 'recurring', recurrence: { frequency: 'weekly', endDate: inDays(30) } }));
    expect(rec.body.data.recurrence.frequency).toBe('weekly');
    const one = await request(app).post(api('/tasks')).set(bearer(c)).send(body({ recurrence: { frequency: 'daily', endDate: inDays(5) }, status: 'completed', proposalCount: 9, customer: 'x' }));
    expect(one.body.data.recurrence).toBeNull();
    expect(one.body.data.status).toBe('open');
    expect(one.body.data.proposalCount).toBe(0);
  });

  test('helpers and anonymous users cannot post tasks', async () => {
    const h = await makeHelper();
    expect((await request(app).post(api('/tasks')).set(bearer(h)).send(body())).status).toBe(403);
    expect((await request(app).post(api('/tasks')).send(body())).status).toBe(401);
  });
});

describe('matching notifications (FR-TSK-03, FR-COM-03)', () => {
  test('only matching, available, badged, unblocked helpers are notified', async () => {
    const c = await registerUser('customer');
    const match = await makeHelper();
    const wrongArea = await makeHelper({ serviceAreas: ['Bhaktapur'] });
    const wrongSkill = await makeHelper({ skills: ['transport'] });
    const noBadge = await registerUser('helper');
    const away = await makeHelper();
    const blocked = await makeHelper();
    await request(app).patch(api('/helpers/me')).set(bearer(away)).send({ availability: { isAvailable: false } });
    await request(app).post(api(`/users/${blocked.id}/block`)).set(bearer(c));
    await createTask(c);
    const got = async (u) => Notification.countDocuments({ user: u.id, type: 'task_matched' });
    expect(await got(match)).toBe(1);
    for (const u of [wrongArea, wrongSkill, noBadge, away, blocked]) expect(await got(u)).toBe(0);
  });
});

describe('helper feed GET /tasks/open (FR-PRO-01)', () => {
  test('matches area and skills; flags locked + missingBadges; hides address', async () => {
    const c = await registerUser('customer');
    const h = await makeHelper({ skills: ['errands', 'child_care'], serviceAreas: ['Lalitpur'] });
    const open = await createTask(c);
    const locked = await createTask(c, { category: 'child_care' });
    await createTask(c, { category: 'transport' }); // not in skills
    await createTask(c, { area: 'Bhaktapur' }); // not in area
    const r = await request(app).get(api('/tasks/open')).set(bearer(h));
    expect(r.status).toBe(200);
    expect(r.body.meta).toMatchObject({ page: 1, limit: 20, total: 2 });
    const byId = Object.fromEntries(r.body.data.map((t) => [t.id, t]));
    expect(byId[open.id]).toMatchObject({ locked: false, missingBadges: [], hasProposed: false });
    expect(byId[locked.id]).toMatchObject({ locked: true, missingBadges: ['reference', 'police_clearance'] });
    r.body.data.forEach((t) => { expect(t.address).toBeUndefined(); expect(t.customer.phone).toBeUndefined(); });
  });

  test('filters by category, area, date and sort; pagination', async () => {
    const c = await registerUser('customer');
    const h = await makeHelper({ serviceAreas: ['Lalitpur', 'Kathmandu'] });
    const a = await createTask(c, { budget: 300, scheduledAt: inDays(3) });
    const b = await createTask(c, { budget: 900, scheduledAt: inDays(2), category: 'document_delivery', area: 'Kathmandu' });
    const get = (q) => request(app).get(api(`/tasks/open?${q}`)).set(bearer(h));
    expect((await get('category=document_delivery')).body.data.map((t) => t.id)).toEqual([b.id]);
    expect((await get('area=Kathmandu')).body.data.map((t) => t.id)).toEqual([b.id]);
    expect((await get(`date=${nepalDateKey(new Date(a.scheduledAt))}`)).body.data.map((t) => t.id)).toEqual([a.id]);
    expect((await get('sort=budget_high')).body.data.map((t) => t.id)).toEqual([b.id, a.id]);
    expect((await get('sort=budget_low')).body.data.map((t) => t.id)).toEqual([a.id, b.id]);
    expect((await get('sort=soonest')).body.data.map((t) => t.id)).toEqual([b.id, a.id]);
    const p1 = await get('limit=1&page=2&sort=budget_low');
    expect(p1.body.meta).toMatchObject({ page: 2, limit: 1, total: 2, pages: 2 });
    expect(p1.body.data).toHaveLength(1);
    expect((await get('category=transport')).body.data).toHaveLength(0); // not a skill
    expect((await get('limit=500')).status).toBe(400);
    expect((await get('sort=random')).status).toBe(400);
  });

  test('excludes blocked customers, cancelled, expired and full tasks; flags own proposals', async () => {
    const c = await registerUser('customer');
    const c2 = await registerUser('customer');
    const h = await makeHelper();
    const keep = await createTask(c);
    const cancelled = await createTask(c);
    await request(app).post(api(`/tasks/${cancelled.id}/cancel`)).set(bearer(c));
    const fromBlocked = await createTask(c2);
    await request(app).post(api(`/users/${c2.id}/block`)).set(bearer(h));
    const r1 = await request(app).get(api('/tasks/open')).set(bearer(h));
    expect(r1.body.data.map((t) => t.id)).toEqual([keep.id]);
    expect(r1.body.data.map((t) => t.id)).not.toContain(fromBlocked.id);
    await propose(h, keep.id);
    const r2 = await request(app).get(api('/tasks/open')).set(bearer(h));
    expect(r2.body.data[0]).toMatchObject({ hasProposed: true });
    await Task.updateOne({ _id: keep.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).get(api('/tasks/open')).set(bearer(h))).body.data).toHaveLength(0);
  });

  test('feed is helper-only', async () => {
    const c = await registerUser('customer');
    expect((await request(app).get(api('/tasks/open')).set(bearer(c))).status).toBe(403);
  });
});

describe('GET /tasks/mine and GET /tasks/:id', () => {
  test('customer lists own tasks with status filter; sees address; others do not', async () => {
    const c = await registerUser('customer');
    const other = await registerUser('customer');
    const h = await makeHelper();
    const admin = await makeAdmin();
    const t = await createTask(c);
    const t2 = await createTask(c);
    await request(app).post(api(`/tasks/${t2.id}/cancel`)).set(bearer(c));
    const all = await request(app).get(api('/tasks/mine')).set(bearer(c));
    expect(all.body.meta.total).toBe(2);
    expect((await request(app).get(api('/tasks/mine?status=cancelled')).set(bearer(c))).body.data.map((x) => x.id)).toEqual([t2.id]);
    expect((await request(app).get(api(`/tasks/${t.id}`)).set(bearer(c))).body.data.address).toBe('Pulchowk, house 12');
    expect((await request(app).get(api(`/tasks/${t.id}`)).set(bearer(admin))).body.data.address).toBe('Pulchowk, house 12');
    const hv = await request(app).get(api(`/tasks/${t.id}`)).set(bearer(h));
    expect(hv.status).toBe(200);
    expect(hv.body.data.address).toBeUndefined();
    expect(hv.body.data).toMatchObject({ locked: false, myProposal: null });
    expect((await request(app).get(api(`/tasks/${t.id}`)).set(bearer(other))).status).toBe(404);
    expect((await request(app).get(api(`/tasks/${t2.id}`)).set(bearer(h))).status).toBe(404); // cancelled and no proposal
  });
});

describe('PATCH /tasks/:id and cancel (FR-TSK-04)', () => {
  test('price/time/location change notifies helpers with active proposals only', async () => {
    const c = await registerUser('customer');
    const h1 = await makeHelper(); const h2 = await makeHelper(); const h3 = await makeHelper();
    const t = await createTask(c);
    await propose(h1, t.id); await propose(h2, t.id); await propose(h3, t.id);
    const p2 = await Proposal.findOne({ task: t.id, helper: h2.id });
    await request(app).post(api(`/proposals/${p2.id}/decline`)).set(bearer(c));

    const title = await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ title: 'New title here' });
    expect(title.status).toBe(200);
    expect(await Notification.countDocuments({ type: 'task_updated' })).toBe(0);

    const r = await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ budget: 800, category: 'transport', status: 'completed' });
    expect(r.body.data).toMatchObject({ budget: 800, category: 'errands', status: 'open' });
    expect(await Notification.countDocuments({ user: h1.id, type: 'task_updated' })).toBe(1);
    expect(await Notification.countDocuments({ user: h3.id, type: 'task_updated' })).toBe(1);
    expect(await Notification.countDocuments({ user: h2.id, type: 'task_updated' })).toBe(0);

    await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ address: 'New address 9' });
    expect(await Notification.countDocuments({ user: h1.id, type: 'task_updated' })).toBe(2);
    await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ budget: 800 }); // unchanged -> no notification
    expect(await Notification.countDocuments({ user: h1.id, type: 'task_updated' })).toBe(2);
  });

  test('validation, ownership and open-only rules', async () => {
    const c = await registerUser('customer'); const o = await registerUser('customer');
    const t = await createTask(c);
    expect((await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ budget: 10 })).status).toBe(400);
    expect((await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ scheduledAt: inDays(-1) })).status).toBe(400);
    expect((await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ scheduleType: 'recurring' })).status).toBe(400);
    expect((await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(o)).send({ budget: 700 })).status).toBe(404);
    await Task.updateOne({ _id: t.id }, { status: 'booked' });
    const r = await request(app).patch(api(`/tasks/${t.id}`)).set(bearer(c)).send({ budget: 700 });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('TASK_NOT_OPEN');
    expect((await request(app).post(api(`/tasks/${t.id}/cancel`)).set(bearer(c))).body.error.code).toBe('TASK_NOT_OPEN');
  });

  test('cancel declines active proposals, notifies helpers and is idempotent', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    await propose(h, t.id);
    const r = await request(app).post(api(`/tasks/${t.id}/cancel`)).set(bearer(c));
    expect(r.body.data.status).toBe('cancelled');
    expect((await Proposal.findOne({ task: t.id })).status).toBe('declined');
    expect(await Notification.countDocuments({ user: h.id, type: 'task_updated' })).toBe(1);
    expect((await request(app).post(api(`/tasks/${t.id}/cancel`)).set(bearer(c))).status).toBe(200);
    expect((await propose(h, t.id)).status).toBe(409);
  });

  test('invite a matching helper (Could): notifies once, validates match', async () => {
    const c = await registerUser('customer'); const h = await makeHelper(); const far = await makeHelper({ serviceAreas: ['Bhaktapur'] });
    const t = await createTask(c);
    expect((await request(app).post(api(`/tasks/${t.id}/invite/${h.id}`)).set(bearer(c))).body.data.invited).toBe(true);
    await request(app).post(api(`/tasks/${t.id}/invite/${h.id}`)).set(bearer(c));
    expect((await Task.findById(t.id)).invitedHelpers).toHaveLength(1);
    expect((await request(app).post(api(`/tasks/${t.id}/invite/${far.id}`)).set(bearer(c))).body.error.code).toBe('HELPER_NOT_MATCHING');
    expect((await request(app).post(api(`/tasks/${t.id}/invite/${c.id}`)).set(bearer(c))).status).toBe(404);
  });
});

describe('badge gating per category (FR-VER-06, BR-06)', () => {
  const GROUPS = [
    ['child_care', ['identity', 'reference', 'police_clearance']],
    ['school_pickup', ['identity', 'reference', 'police_clearance']],
    ['hospital_accompaniment', ['identity', 'reference', 'healthcare_qualification']],
    ['elder_care_medical', ['identity', 'reference', 'healthcare_qualification']],
    ['transport', ['identity', 'reference']],
    ['elder_checkin', ['identity']],
    ['errands', ['identity']],
    ['grocery_delivery', ['identity']],
    ['medicine_collection', ['identity']],
    ['document_delivery', ['identity']],
  ];

  test.each(GROUPS)('%s requires %j', async (category, required) => {
    const c = await registerUser('customer');
    const task = await createTask(c, { category });
    const none = await registerUser('helper');
    const r0 = await propose(none, task.id);
    expect(r0.status).toBe(403);
    expect(r0.body.error.code).toBe('BADGES_REQUIRED');
    expect(r0.body.error.details.missingBadges).toEqual(required);

    if (required.length > 1) {
      const partial = await makeHelper({}, required.slice(0, -1));
      const r1 = await propose(partial, task.id);
      expect(r1.status).toBe(403);
      expect(r1.body.error.details.missingBadges).toEqual(required.slice(-1));
    }
    const full = await makeHelper({}, required);
    expect((await propose(full, task.id)).status).toBe(201);
  });

  test('extra badges do not substitute for required ones (healthcare needs reference + identity too)', async () => {
    const c = await registerUser('customer');
    const t = await createTask(c, { category: 'hospital_accompaniment' });
    const h = await makeHelper({}, ['identity', 'police_clearance']);
    const r = await propose(h, t.id);
    expect(r.body.error.details.missingBadges).toEqual(['reference', 'healthcare_qualification']);
    await giveBadges(h, ['reference', 'healthcare_qualification']);
    expect((await propose(h, t.id)).status).toBe(201);
  });
});
