const fs = require('fs');
const { app, request, registerUser, makeAdmin, bearer } = require('./helpers/factory');
const { png, jpeg, pdf } = require('./helpers/files');
const { VerificationItem, HelperProfile, Notification } = require('../src/models');
const { resolveStored } = require('../src/utils/files');

const api = (p) => `/api/v1${p}`;

const submitIdentity = (user, { extra } = {}) => {
  const r = request(app).post(api('/verification')).set(bearer(user)).field('type', 'identity').field('labels', 'citizenship_front,selfie').field('documentNumber', '12-34-56');
  r.attach('files', png(), { filename: 'front.png', contentType: 'image/png' });
  r.attach('files', jpeg(), { filename: 'selfie.jpg', contentType: 'image/jpeg' });
  return extra ? extra(r) : r;
};

describe('verification upload (FR-VER-01/02)', () => {
  test('helper submits identity with ID + selfie; response lists files as API urls (no paths)', async () => {
    const h = await registerUser('helper');
    const r = await submitIdentity(h);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ type: 'identity', status: 'pending', user: h.id });
    expect(r.body.data.files).toHaveLength(2);
    expect(r.body.data.files[0].url).toBe(`/api/v1/verification/files/${r.body.data.id}/0`);
    expect(JSON.stringify(r.body)).not.toMatch(/uploads|\.png|\.jpg/);
    const list = await request(app).get(api('/verification/me')).set(bearer(h));
    expect(list.body.meta.total).toBe(1);
  });

  test('customer can submit identity but not other types; admin cannot submit', async () => {
    const c = await registerUser('customer');
    expect((await submitIdentity(c)).status).toBe(201);
    const police = await request(app).post(api('/verification')).set(bearer(c)).field('type', 'police_clearance').field('labels', 'document').attach('files', pdf(), { filename: 'p.pdf', contentType: 'application/pdf' });
    expect(police.status).toBe(403);
    const admin = await makeAdmin();
    expect((await submitIdentity(admin)).status).toBe(403);
  });

  test('identity requires a selfie and a document; label count must match files', async () => {
    const h = await registerUser('helper');
    const noSelfie = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'identity').field('labels', 'citizenship_front').attach('files', png(), { filename: 'a.png', contentType: 'image/png' });
    expect(noSelfie.status).toBe(400);
    expect(noSelfie.body.error.code).toBe('INVALID_VERIFICATION');
    const mismatch = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'identity').field('labels', 'selfie').attach('files', png(), { filename: 'a.png', contentType: 'image/png' }).attach('files', png(), { filename: 'b.png', contentType: 'image/png' });
    expect(mismatch.status).toBe(400);
    expect(await VerificationItem.countDocuments({ user: h.id })).toBe(0);
  });

  test('reference needs contact details; documents need a file', async () => {
    const h = await registerUser('helper');
    const noContact = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'reference');
    expect(noContact.body.error.code).toBe('INVALID_VERIFICATION');
    const ref = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'reference').field('referenceName', 'Gita Rai').field('referencePhone', '9841000000').field('referenceRelation', 'Former employer');
    expect(ref.status).toBe(201);
    expect(ref.body.data.referenceContact.phone).toBe('+9779841000000');
    const noFile = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'police_clearance');
    expect(noFile.status).toBe(400);
    const pc = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'healthcare_qualification').field('labels', 'document').attach('files', pdf(), { filename: 'q.pdf', contentType: 'application/pdf' });
    expect(pc.status).toBe(201);
  });

  test('upload limits: oversize, wrong type, fake content, too many files', async () => {
    const h = await registerUser('helper');
    const big = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'police_clearance').field('labels', 'document').attach('files', Buffer.concat([pdf(), Buffer.alloc(1.2 * 1024 * 1024)]), { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(big.status).toBe(413);
    const txt = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'police_clearance').field('labels', 'document').attach('files', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(txt.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    const fake = await request(app).post(api('/verification')).set(bearer(h)).field('type', 'police_clearance').field('labels', 'document').attach('files', Buffer.from('MZ not a pdf'), { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(fake.body.error.code).toBe('INVALID_FILE');
    const many = request(app).post(api('/verification')).set(bearer(h)).field('type', 'identity').field('labels', 'selfie');
    for (let i = 0; i < 5; i += 1) many.attach('files', png(), { filename: `f${i}.png`, contentType: 'image/png' });
    const manyRes = await many;
    expect(manyRes.status).toBe(400);
    expect(manyRes.body.error.code).toBe('TOO_MANY_FILES');
    expect(await VerificationItem.countDocuments({ user: h.id })).toBe(0);
    expect(fs.readdirSync(resolveStored(`verification/${h.id}`))).toHaveLength(0); // rejected uploads are removed
  });

  test('only one pending/approved item per type; rejected items can be resubmitted', async () => {
    const h = await registerUser('helper');
    const admin = await makeAdmin();
    const first = await submitIdentity(h);
    expect((await submitIdentity(h)).body.error.code).toBe('VERIFICATION_EXISTS');
    await request(app).post(api(`/admin/verifications/${first.body.data.id}/reject`)).set(bearer(admin)).send({ reason: 'Selfie is blurry' });
    expect((await submitIdentity(h)).status).toBe(201);
  });

  test('delete: pending/rejected only, files removed from disk', async () => {
    const h = await registerUser('helper');
    const admin = await makeAdmin();
    const a = await submitIdentity(h);
    const item = await VerificationItem.findById(a.body.data.id).lean();
    const abs = resolveStored(item.files[0].path);
    expect(fs.existsSync(abs)).toBe(true);
    expect((await request(app).delete(api(`/verification/${a.body.data.id}`)).set(bearer(h))).status).toBe(200);
    expect(fs.existsSync(abs)).toBe(false);
    const b = await submitIdentity(h);
    await request(app).post(api(`/admin/verifications/${b.body.data.id}/approve`)).set(bearer(admin));
    const del = await request(app).delete(api(`/verification/${b.body.data.id}`)).set(bearer(h));
    expect(del.status).toBe(409);
    const other = await registerUser('helper');
    expect((await request(app).delete(api(`/verification/${b.body.data.id}`)).set(bearer(other))).status).toBe(404);
  });
});

describe('file access (NFR-PRI-01)', () => {
  test('owner and admin can stream; everyone else gets 403; no static route', async () => {
    const h = await registerUser('helper');
    const other = await registerUser('helper');
    const customer = await registerUser('customer');
    const admin = await makeAdmin();
    const sub = await submitIdentity(h);
    const url = sub.body.data.files[0].url;

    const own = await request(app).get(url).set(bearer(h));
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('image/png');
    expect(own.headers['cache-control']).toContain('no-store');
    expect((await request(app).get(url).set(bearer(admin))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(other))).status).toBe(403);
    expect((await request(app).get(url).set(bearer(customer))).status).toBe(403);
    expect((await request(app).get(url)).status).toBe(401);
    expect((await request(app).get(url.replace(/\/0$/, '/3')).set(bearer(h))).status).toBe(404);
    expect((await request(app).get(api('/verification/files/000000000000000000000000/0')).set(bearer(h))).status).toBe(404);
    expect((await request(app).get('/uploads/verification')).status).toBe(404);
  });
});

describe('admin review and badge derivation (FR-VER-03/04, NFR-TRU-01)', () => {
  test('approve sets exactly that badge, notifies the helper; reject requires a reason', async () => {
    const h = await registerUser('helper');
    const admin = await makeAdmin();
    const id = (await submitIdentity(h)).body.data.id;

    const queue = await request(app).get(api('/admin/verifications?status=pending')).set(bearer(admin));
    expect(queue.body.data.map((i) => i.id)).toContain(id);
    expect((await request(app).get(api(`/admin/verifications/${id}`)).set(bearer(admin))).body.data.user.name).toBe(h.user.name);

    expect((await request(app).post(api(`/admin/verifications/${id}/reject`)).set(bearer(admin)).send({})).status).toBe(400);
    expect((await request(app).post(api(`/admin/verifications/${id}/reject`)).set(bearer(admin)).send({ reason: ' ' })).status).toBe(400);
    expect((await HelperProfile.findOne({ user: h.id }).lean()).badges.identity).toBe(false);

    const ok = await request(app).post(api(`/admin/verifications/${id}/approve`)).set(bearer(admin));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'approved', reviewer: admin.id });
    const me = await request(app).get(api('/helpers/me')).set(bearer(h));
    expect(me.body.data.badges).toEqual({ identity: true, reference: false, police_clearance: false, healthcare_qualification: false });
    expect(me.body.data.verifiedCount).toBe(1);
    expect((await request(app).post(api(`/admin/verifications/${id}/approve`)).set(bearer(admin))).status).toBe(200); // idempotent
    const conflict = await request(app).post(api(`/admin/verifications/${id}/reject`)).set(bearer(admin)).send({ reason: 'Changed my mind' });
    expect(conflict.status).toBe(409);
    expect(await Notification.countDocuments({ user: h.id, type: 'verification_approved' })).toBe(1);
  });

  test('reject stores the reason and notifies; badge stays false', async () => {
    const h = await registerUser('helper');
    const admin = await makeAdmin();
    const id = (await submitIdentity(h)).body.data.id;
    const rej = await request(app).post(api(`/admin/verifications/${id}/reject`)).set(bearer(admin)).send({ reason: 'Document expired' });
    expect(rej.body.data).toMatchObject({ status: 'rejected', reason: 'Document expired' });
    const mine = await request(app).get(api('/verification/me')).set(bearer(h));
    expect(mine.body.data[0].reason).toBe('Document expired');
    const n = await Notification.findOne({ user: h.id, type: 'verification_rejected' }).lean();
    expect(n.body).toContain('Document expired');
    expect((await HelperProfile.findOne({ user: h.id }).lean()).badges.identity).toBe(false);
  });

  test('badges cannot be set by the client (profile patch, register)', async () => {
    const h = await registerUser('helper');
    const patch = await request(app).patch(api('/helpers/me')).set(bearer(h)).send({ badges: { identity: true }, ratingAverage: 5, completedTasks: 99, bio: 'hi' });
    expect(patch.status).toBe(200);
    expect(patch.body.data.badges.identity).toBe(false);
    expect(patch.body.data.ratingAverage).toBe(0);
    expect(patch.body.data.completedTasks).toBe(0);
    const reg = await registerUser('helper', { badges: { identity: true, reference: true } });
    expect((await HelperProfile.findOne({ user: reg.id }).lean()).badges.identity).toBe(false);
  });

  test('admin endpoints are admin-only (403) and need auth (401)', async () => {
    const h = await registerUser('helper');
    const c = await registerUser('customer');
    const id = (await submitIdentity(h)).body.data.id;
    for (const u of [h, c]) {
      expect((await request(app).get(api('/admin/verifications')).set(bearer(u))).status).toBe(403);
      expect((await request(app).get(api(`/admin/verifications/${id}`)).set(bearer(u))).status).toBe(403);
      expect((await request(app).post(api(`/admin/verifications/${id}/approve`)).set(bearer(u))).status).toBe(403);
      expect((await request(app).post(api(`/admin/verifications/${id}/reject`)).set(bearer(u)).send({ reason: 'nope nope' })).status).toBe(403);
    }
    expect((await request(app).get(api('/admin/verifications'))).status).toBe(401);
  });
});

describe('helper profile and meta config', () => {
  test('GET/PATCH /helpers/me with availability; role guard; validation', async () => {
    const h = await registerUser('helper');
    const c = await registerUser('customer');
    expect((await request(app).get(api('/helpers/me')).set(bearer(c))).status).toBe(403);
    const patch = await request(app).patch(api('/helpers/me')).set(bearer(h)).send({
      skills: ['errands', 'child_care'], serviceAreas: ['bhaktapur'], bio: 'Experienced caregiver',
      availability: { isAvailable: false, slots: [{ day: 'mon', from: '09:00', to: '17:00' }] },
    });
    expect(patch.status).toBe(200);
    expect(patch.body.data).toMatchObject({ skills: ['errands', 'child_care'], serviceAreas: ['Bhaktapur'], bio: 'Experienced caregiver' });
    expect(patch.body.data.availability).toEqual({ isAvailable: false, slots: [{ day: 'mon', from: '09:00', to: '17:00' }] });
    expect((await request(app).patch(api('/helpers/me')).set(bearer(h)).send({ availability: { slots: [{ day: 'mon', from: '18:00', to: '09:00' }] } })).status).toBe(400);
    expect((await request(app).patch(api('/helpers/me')).set(bearer(h)).send({ skills: ['nope'] })).status).toBe(400);
    expect((await request(app).patch(api('/helpers/me')).set(bearer(h)).send({ skills: [] })).status).toBe(400);
  });

  test('public helper profile: separate badges, count, disclaimer, no fullyVerified, no phone', async () => {
    const h = await registerUser('helper');
    const c = await registerUser('customer');
    const admin = await makeAdmin();
    const id = (await submitIdentity(h)).body.data.id;
    await request(app).post(api(`/admin/verifications/${id}/approve`)).set(bearer(admin));
    const r = await request(app).get(api(`/helpers/${h.id}`)).set(bearer(c));
    expect(r.status).toBe(200);
    expect(r.body.data.disclaimer).toBe('Verified means documents were reviewed, not a safety guarantee.');
    expect(r.body.data.badges.identity).toBe(true);
    expect(r.body.data.verifiedCount).toBe(1);
    expect(r.body.data.phone).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toMatch(/fullyVerified/i);
    expect((await request(app).get(api(`/helpers/${c.id}`)).set(bearer(c))).status).toBe(404); // a customer is not a helper
    expect((await request(app).get(api('/helpers/not-an-id')).set(bearer(c))).status).toBe(400);
  });

  test('GET /meta/config is public and carries the 10 categories with badge rules', async () => {
    const r = await request(app).get(api('/meta/config'));
    expect(r.status).toBe(200);
    expect(r.body.data.categories).toHaveLength(10);
    expect(r.body.data.categories.find((c) => c.key === 'transport').requiredBadges).toEqual(['identity', 'reference']);
    expect(r.body.data.settings).toMatchObject({ commissionRate: 0.1, proposalLimit: 10, taskExpiryDays: 7 });
    expect(r.body.data.areas).toContain('Lalitpur');
    expect(r.body.data.badges).toHaveLength(4);
    expect(r.body.data.disclaimer).toMatch(/not a safety guarantee/);
  });
});
