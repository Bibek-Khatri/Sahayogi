const { app, request, registerUser, makeHelper, createTask, propose, bearer, setSettings, clearDb } = require('./helpers/factory');
const { Notification, Task, Proposal, HelperProfile } = require('../src/models');

const api = (p) => `/api/v1${p}`;
beforeEach(clearDb);

describe('create proposal (FR-PRO-02, BR-05)', () => {
  test('helper proposes; customer is notified; response has no contact details', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const r = await propose(h, t.id, { price: 550, message: 'Happy to help', availabilityNote: 'Free all day' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ task: t.id, helper: h.id, price: 550, status: 'sent', confirmedTime: true, availabilityNote: 'Free all day' });
    expect((await Task.findById(t.id)).proposalCount).toBe(1);
    const n = await Notification.findOne({ user: c.id, type: 'proposal_received' }).lean();
    expect(n.data).toMatchObject({ taskId: t.id, proposalId: r.body.data.id });
  });

  test.each([
    ['price below 50', { price: 49 }], ['non-integer price', { price: 100.5 }], ['message over 500', { message: 'x'.repeat(501) }],
    ['missing price', { price: undefined }], ['confirmedTime not boolean', { confirmedTime: 'yes' }],
  ])('rejects %s', async (_n, o) => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const r = await propose(h, t.id, o);
    expect(r.status).toBe(400);
  });

  test('message of exactly 500 characters is accepted', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    expect((await propose(h, t.id, { message: 'x'.repeat(500) })).status).toBe(201);
  });

  test('duplicate proposal -> 409 DUPLICATE_PROPOSAL and no extra slot used', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    await propose(h, t.id);
    const r = await propose(h, t.id);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('DUPLICATE_PROPOSAL');
    expect((await Task.findById(t.id)).proposalCount).toBe(1);
  });

  test('concurrent duplicate submissions create exactly one proposal', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const rs = await Promise.all([1, 2, 3, 4].map(() => propose(h, t.id)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await Proposal.countDocuments({ task: t.id })).toBe(1);
    expect((await Task.findById(t.id)).proposalCount).toBe(1);
  });

  test('own task is rejected (BR-05), also when the poster is a helper account', async () => {
    const h = await makeHelper();
    const t = await Task.create({ customer: h.id, category: 'errands', title: 'Own', description: 'mine mine', scheduledAt: new Date(Date.now() + 2 * 86400000), area: 'Lalitpur', address: 'x y z', budget: 500, expiresAt: new Date(Date.now() + 5 * 86400000) });
    const r = await propose(h, t.id);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('OWN_TASK');
  });

  test('customers cannot propose; skills/area must match; blocked pairs get 404', async () => {
    const c = await registerUser('customer'); const c2 = await registerUser('customer');
    const t = await createTask(c);
    expect((await request(app).post(api(`/tasks/${t.id}/proposals`)).set(bearer(c2)).send({ price: 500 })).status).toBe(403);
    const wrongArea = await makeHelper({ serviceAreas: ['Bhaktapur'] });
    expect((await propose(wrongArea, t.id)).body.error.code).toBe('TASK_NOT_MATCHING');
    const wrongSkill = await makeHelper({ skills: ['transport'] });
    expect((await propose(wrongSkill, t.id)).body.error.code).toBe('TASK_NOT_MATCHING');
    const h = await makeHelper();
    await request(app).post(api(`/users/${h.id}/block`)).set(bearer(c));
    expect((await propose(h, t.id)).status).toBe(404);
  });

  test('closed tasks reject proposals (cancelled, booked, expired, started)', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    for (const patch of [{ status: 'cancelled' }, { status: 'booked' }, { status: 'open', scheduledAt: new Date(Date.now() - 1000) }, { status: 'open', scheduledAt: new Date(Date.now() + 86400000), expiresAt: new Date(Date.now() - 1000) }]) {
      await Task.updateOne({ _id: t.id }, patch);
      const r = await propose(h, t.id);
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('TASK_CLOSED');
    }
    expect((await propose(h, '000000000000000000000000')).status).toBe(404);
  });
});

describe('proposal limit (FR-PRO-03, FR-TSK-05)', () => {
  afterEach(() => setSettings({ proposalLimit: 10 }));

  test('limit comes from Settings; reaching it closes the task; a withdrawal frees a slot', async () => {
    await setSettings({ proposalLimit: 2 });
    const c = await registerUser('customer');
    const [h1, h2, h3] = [await makeHelper(), await makeHelper(), await makeHelper()];
    const t = await createTask(c);
    const p1 = await propose(h1, t.id); await propose(h2, t.id);
    const over = await propose(h3, t.id);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('PROPOSAL_LIMIT_REACHED');
    expect((await request(app).get(api('/tasks/open')).set(bearer(h3))).body.data).toHaveLength(0); // closed in the feed
    await request(app).post(api(`/proposals/${p1.body.data.id}/withdraw`)).set(bearer(h1));
    expect((await propose(h3, t.id)).status).toBe(201);
    expect((await Task.findById(t.id)).proposalCount).toBe(2);
  });

  test('concurrent proposals never exceed the limit', async () => {
    await setSettings({ proposalLimit: 3 });
    const c = await registerUser('customer');
    const helpers = await Promise.all([1, 2, 3, 4, 5, 6].map(() => makeHelper()));
    const t = await createTask(c);
    const rs = await Promise.all(helpers.map((h) => propose(h, t.id)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3);
    expect(await Proposal.countDocuments({ task: t.id })).toBe(3);
  });
});

describe('edit / withdraw (FR-PRO-04) and status (FR-PRO-11)', () => {
  test('edit while sent/shortlisted, notify customer; cannot edit others or after decline', async () => {
    const c = await registerUser('customer'); const h = await makeHelper(); const other = await makeHelper();
    const t = await createTask(c);
    const p = (await propose(h, t.id)).body.data;
    const r = await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(h)).send({ price: 500, message: 'Updated', status: 'accepted', helper: other.id });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ price: 500, message: 'Updated', status: 'sent', helper: h.id });
    expect(await Notification.countDocuments({ user: c.id, type: 'proposal_received' })).toBe(2);
    expect((await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(h)).send({})).status).toBe(400);
    expect((await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(h)).send({ price: 10 })).status).toBe(400);
    expect((await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(other)).send({ price: 400 })).status).toBe(404);
    await request(app).post(api(`/proposals/${p.id}/decline`)).set(bearer(c));
    const late = await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(h)).send({ price: 400 });
    expect(late.status).toBe(409);
    expect((await request(app).post(api(`/proposals/${p.id}/withdraw`)).set(bearer(h))).status).toBe(409);
  });

  test('withdraw is idempotent and frees a slot once', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const p = (await propose(h, t.id)).body.data;
    expect((await request(app).post(api(`/proposals/${p.id}/withdraw`)).set(bearer(h))).body.data.status).toBe('withdrawn');
    expect((await request(app).post(api(`/proposals/${p.id}/withdraw`)).set(bearer(h))).status).toBe(200);
    expect((await Task.findById(t.id)).proposalCount).toBe(0);
    expect((await propose(h, t.id)).status).toBe(409); // a withdrawn proposal cannot be re-sent
  });

  test('GET /proposals/mine filters by status, paginates and shows a task summary without address', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const [t1, t2, t3] = [await createTask(c), await createTask(c), await createTask(c)];
    const p1 = (await propose(h, t1.id)).body.data; await propose(h, t2.id); await propose(h, t3.id);
    await request(app).post(api(`/proposals/${p1.id}/withdraw`)).set(bearer(h));
    const all = await request(app).get(api('/proposals/mine?limit=2')).set(bearer(h));
    expect(all.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, pages: 2 });
    expect(all.body.data[0].task).toMatchObject({ title: 'Errands', area: 'Lalitpur', status: 'open' });
    expect(all.body.data[0].task.address).toBeUndefined();
    expect((await request(app).get(api('/proposals/mine?status=withdrawn')).set(bearer(h))).body.data.map((p) => p.id)).toEqual([p1.id]);
    expect((await request(app).get(api('/proposals/mine?status=bogus')).set(bearer(h))).status).toBe(400);
    expect((await request(app).get(api('/proposals/mine')).set(bearer(c))).status).toBe(403);
  });
});

describe('customer views, shortlist, decline (FR-PRO-06/07/09)', () => {
  test('list shows helper card data, hides phone, supports sort and pagination, hides withdrawn', async () => {
    const c = await registerUser('customer');
    const [a, b, d] = [await makeHelper({ name: 'Anita A' }), await makeHelper({ name: 'Bina B' }), await makeHelper({ name: 'Chitra C' })];
    await HelperProfile.updateOne({ user: a.id }, { ratingAverage: 4.2, ratingCount: 5, completedTasks: 50 });
    await HelperProfile.updateOne({ user: b.id }, { ratingAverage: 4.9, ratingCount: 9, completedTasks: 10 });
    await HelperProfile.updateOne({ user: d.id }, { ratingAverage: 3.0, ratingCount: 2, completedTasks: 99 });
    const t = await createTask(c);
    const pa = (await propose(a, t.id, { price: 700 })).body.data;
    await propose(b, t.id, { price: 500 });
    await propose(d, t.id, { price: 600 });
    const names = async (q) => (await request(app).get(api(`/tasks/${t.id}/proposals?${q}`)).set(bearer(c))).body.data.map((p) => p.helper.name);
    expect(await names('sort=price')).toEqual(['Bina B', 'Chitra C', 'Anita A']);
    expect(await names('sort=rating')).toEqual(['Bina B', 'Anita A', 'Chitra C']);
    expect(await names('sort=completed')).toEqual(['Chitra C', 'Anita A', 'Bina B']);
    const page = await request(app).get(api(`/tasks/${t.id}/proposals?sort=price&limit=2&page=2`)).set(bearer(c));
    expect(page.body.meta).toMatchObject({ page: 2, limit: 2, total: 3 });
    expect(page.body.data).toHaveLength(1);
    const first = (await request(app).get(api(`/tasks/${t.id}/proposals?sort=rating`)).set(bearer(c))).body.data[0];
    expect(first.helper).toMatchObject({ name: 'Bina B', ratingAverage: 4.9, ratingCount: 9, completedTasks: 10, verifiedCount: 1 });
    expect(first.helper.badges).toEqual({ identity: true, reference: false, police_clearance: false, healthcare_qualification: false });
    expect(first.helper.phone).toBeUndefined();
    await request(app).post(api(`/proposals/${pa.id}/withdraw`)).set(bearer(a));
    expect(await names('sort=price')).toEqual(['Bina B', 'Chitra C']);
    expect((await request(app).get(api(`/tasks/${t.id}/proposals?status=withdrawn`)).set(bearer(c))).body.data).toHaveLength(1);
    expect((await request(app).get(api(`/tasks/${t.id}/proposals?sort=magic`)).set(bearer(c))).status).toBe(400);
  });

  test('only the task owner (or admin) can list; blocked helpers are hidden', async () => {
    const c = await registerUser('customer'); const other = await registerUser('customer'); const h = await makeHelper(); const h2 = await makeHelper();
    const t = await createTask(c);
    await propose(h, t.id); await propose(h2, t.id);
    expect((await request(app).get(api(`/tasks/${t.id}/proposals`)).set(bearer(other))).status).toBe(404);
    expect((await request(app).get(api(`/tasks/${t.id}/proposals`)).set(bearer(h))).status).toBe(403);
    await request(app).post(api(`/users/${h2.id}/block`)).set(bearer(c));
    expect((await request(app).get(api(`/tasks/${t.id}/proposals`)).set(bearer(c))).body.data.map((p) => p.helper.id)).toEqual([h.id]);
  });

  test('shortlist then decline; slot freed; helper notified; wrong owner 404; idempotent', async () => {
    const c = await registerUser('customer'); const o = await registerUser('customer'); const h = await makeHelper();
    const t = await createTask(c);
    const p = (await propose(h, t.id)).body.data;
    expect((await request(app).post(api(`/proposals/${p.id}/shortlist`)).set(bearer(o))).status).toBe(404);
    expect((await request(app).post(api(`/proposals/${p.id}/shortlist`)).set(bearer(c))).body.data.status).toBe('shortlisted');
    expect((await request(app).post(api(`/proposals/${p.id}/shortlist`)).set(bearer(c))).status).toBe(200);
    const edited = await request(app).patch(api(`/proposals/${p.id}`)).set(bearer(h)).send({ price: 520 });
    expect(edited.body.data.status).toBe('shortlisted');
    expect((await request(app).post(api(`/proposals/${p.id}/decline`)).set(bearer(c))).body.data.status).toBe('declined');
    expect((await request(app).post(api(`/proposals/${p.id}/decline`)).set(bearer(c))).status).toBe(200);
    expect((await request(app).post(api(`/proposals/${p.id}/shortlist`)).set(bearer(c))).status).toBe(409);
    expect((await Task.findById(t.id)).proposalCount).toBe(0);
    expect(await Notification.countDocuments({ user: h.id, type: 'proposal_declined' })).toBe(1);
  });
});
