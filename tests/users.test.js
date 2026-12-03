const { app, request, registerUser, makeAdmin, bearer } = require('./helpers/factory');
const { png, pdf } = require('./helpers/files');
const { User } = require('../src/models');

const api = (p) => `/api/v1${p}`;

describe('profile', () => {
  test('PATCH /users/me updates safe fields only and ignores role/status/phone', async () => {
    const u = await registerUser('customer');
    const r = await request(app).patch(api('/users/me')).set(bearer(u)).send({ name: 'New Name', area: 'bhaktapur', address: 'Ward 4', role: 'admin', status: 'suspended', phone: '9800000001' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ name: 'New Name', area: 'Bhaktapur', address: 'Ward 4', role: 'customer', status: 'active', phone: u.phone });
  });

  test('invalid area is rejected', async () => {
    const u = await registerUser('customer');
    const r = await request(app).patch(api('/users/me')).set(bearer(u)).send({ area: 'Pokhara' });
    expect(r.status).toBe(400);
  });

  test('public profile hides phone and address from strangers; blocked users get 404', async () => {
    const a = await registerUser('customer', { name: 'Alice A' });
    const b = await registerUser('helper', { name: 'Bob B' });
    await request(app).patch(api('/users/me')).set(bearer(a)).send({ address: 'Secret street' });
    const pub = await request(app).get(api(`/users/${a.id}/public`)).set(bearer(b));
    expect(pub.status).toBe(200);
    expect(pub.body.data.phone).toBeUndefined();
    expect(pub.body.data.address).toBeUndefined();
    expect(pub.body.data.name).toBe('Alice A');
    const helperPub = await request(app).get(api(`/users/${b.id}/public`)).set(bearer(a));
    expect(helperPub.body.data.badges).toBeDefined();
    expect(helperPub.body.data.phone).toBeUndefined();

    await request(app).post(api(`/users/${a.id}/block`)).set(bearer(b));
    expect((await request(app).get(api(`/users/${b.id}/public`)).set(bearer(a))).status).toBe(404);
  });

  test('admin accounts are not publicly visible', async () => {
    const admin = await makeAdmin();
    const u = await registerUser('customer');
    expect((await request(app).get(api(`/users/${admin.id}/public`)).set(bearer(u))).status).toBe(404);
  });
});

describe('avatar', () => {
  test('upload, fetch through the API, replace', async () => {
    const u = await registerUser('customer');
    const up = await request(app).post(api('/users/me/avatar')).set(bearer(u)).attach('avatar', png(), { filename: 'a.png', contentType: 'image/png' });
    expect(up.status).toBe(200);
    expect(up.body.data.avatarUrl).toBe(`/api/v1/users/${u.id}/avatar`);
    const get = await request(app).get(api(`/users/${u.id}/avatar`)).set(bearer(u));
    expect(get.status).toBe(200);
    expect(get.headers['content-type']).toBe('image/png');
    const again = await request(app).post(api('/users/me/avatar')).set(bearer(u)).attach('avatar', png(), { filename: 'b.png', contentType: 'image/png' });
    expect(again.status).toBe(200);
    expect((await request(app).get(api(`/users/${u.id}/avatar`))).status).toBe(401);
  });

  test('rejects wrong type, fake content, oversize and missing file', async () => {
    const u = await registerUser('customer');
    const pdfRes = await request(app).post(api('/users/me/avatar')).set(bearer(u)).attach('avatar', pdf(), { filename: 'a.pdf', contentType: 'application/pdf' });
    expect(pdfRes.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
    const fake = await request(app).post(api('/users/me/avatar')).set(bearer(u)).attach('avatar', Buffer.from('not an image at all'), { filename: 'a.png', contentType: 'image/png' });
    expect(fake.status).toBe(400);
    expect(fake.body.error.code).toBe('INVALID_FILE');
    const big = await request(app).post(api('/users/me/avatar')).set(bearer(u)).attach('avatar', Buffer.concat([png(), Buffer.alloc(1.2 * 1024 * 1024)]), { filename: 'a.png', contentType: 'image/png' });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe('FILE_TOO_LARGE');
    const none = await request(app).post(api('/users/me/avatar')).set(bearer(u));
    expect(none.body.error.code).toBe('FILE_REQUIRED');
    expect((await request(app).get(api(`/users/${u.id}/avatar`)).set(bearer(u))).status).toBe(404);
  });
});

describe('block / unblock (FR-CMP-02)', () => {
  test('idempotent block, list, unblock, self/admin rejected', async () => {
    const a = await registerUser('customer');
    const b = await registerUser('helper');
    const admin = await makeAdmin();
    expect((await request(app).post(api(`/users/${b.id}/block`)).set(bearer(a))).status).toBe(200);
    expect((await request(app).post(api(`/users/${b.id}/block`)).set(bearer(a))).status).toBe(200);
    const list = await request(app).get(api('/users/me/blocked')).set(bearer(a));
    expect(list.body.meta).toMatchObject({ page: 1, limit: 20, total: 1 });
    expect(list.body.data[0].user.id).toBe(b.id);
    expect((await request(app).post(api(`/users/${a.id}/block`)).set(bearer(a))).status).toBe(400);
    expect((await request(app).post(api(`/users/${admin.id}/block`)).set(bearer(a))).body.error.code).toBe('CANNOT_BLOCK_ADMIN');
    expect((await request(app).delete(api(`/users/${b.id}/block`)).set(bearer(a))).status).toBe(200);
    expect((await request(app).get(api('/users/me/blocked')).set(bearer(a))).body.meta.total).toBe(0);
  });
});

describe('delete account (NFR-PRI-03)', () => {
  test('requires password+confirm, anonymises, revokes tokens, frees the phone hash', async () => {
    const u = await registerUser('customer');
    expect((await request(app).delete(api('/users/me')).set(bearer(u)).send({ password: u.password })).status).toBe(400);
    expect((await request(app).delete(api('/users/me')).set(bearer(u)).send({ password: 'Wrong1234', confirm: true })).body.error.code).toBe('WRONG_PASSWORD');
    const del = await request(app).delete(api('/users/me')).set(bearer(u)).send({ password: u.password, confirm: true });
    expect(del.status).toBe(200);
    const doc = await User.findById(u.id).lean();
    expect(doc.name).toBe('Deleted user');
    expect(doc.status).toBe('deleted');
    expect(doc.phone).toMatch(/^deleted:[0-9a-f]{24}$/);
    expect(doc.deletionRequestedAt).toBeTruthy();
    expect((await request(app).get(api('/users/me')).set(bearer(u))).status).toBe(401);
    expect((await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password })).status).toBe(401);
    expect((await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh })).status).toBe(401);
    const again = await registerUser('customer', { phone: u.phone.replace('+977', '') }); // number can be reused
    expect(again.id).not.toBe(u.id);
  });
});
