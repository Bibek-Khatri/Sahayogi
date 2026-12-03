'use strict';
// End-to-end smoke test. Prints PASS/FAIL per step; exit code 1 if anything fails.
//   npm run smoke            against a running server (default http://localhost:5000/api/v1, needs OTP_DEV_MODE=true)
//   npm run smoke:memory     starts an in-memory MongoDB + the API in-process (no Atlas needed)
// Env: BASE_URL, ADMIN_PHONE, ADMIN_PASSWORD
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function runSmoke(baseUrl, { adminPhone = '+9779800000000', adminPassword = 'Admin@12345', log = console.log } = {}) {
  const results = [];
  const ctx = {};
  const rnd = () => String(Math.floor(10000000 + Math.random() * 89999999));
  const customerPhone = `98${rnd()}`;
  const helperPhone = `97${rnd()}`;

  async function call(method, path, { token, body, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body: payload });
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON (file) response */ }
    return { status: res.status, body: json };
  }
  const expect = (cond, msg) => { if (!cond) throw new Error(msg); };
  const expectStatus = (r, code) => expect(r.status === code, `expected HTTP ${code}, got ${r.status} ${r.body && r.body.error ? `${r.body.error.code}: ${r.body.error.message}` : ''}`);

  async function step(name, fn) {
    try {
      await fn();
      results.push({ name, ok: true });
      log(`PASS  ${name}`);
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
      log(`FAIL  ${name}  ->  ${err.message}`);
    }
  }
  const when = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const dob = new Date(Date.now() - 30 * 365.25 * 86400000).toISOString().slice(0, 10);

  await step('health endpoint', async () => {
    const r = await fetch(baseUrl.replace(/\/api\/v1$/, '/health'));
    expect(r.status === 200, `HTTP ${r.status}`);
  });
  await step('GET /meta/config has 10 categories', async () => {
    const r = await call('GET', '/meta/config');
    expectStatus(r, 200);
    expect(r.body.data.categories.length === 10, 'categories != 10');
  });
  await step('register customer (phone + password)', async () => {
    const r = await call('POST', '/auth/register', { body: { role: 'customer', name: 'Smoke Customer', phone: customerPhone, password: 'Smoke@12345' } });
    expectStatus(r, 201);
    expect(r.body.data.devOtp, 'devOtp missing - run the server with OTP_DEV_MODE=true');
    ctx.customerOtp = r.body.data.devOtp;
  });
  await step('verify customer OTP -> tokens', async () => {
    const r = await call('POST', '/auth/verify-otp', { body: { phone: customerPhone, code: ctx.customerOtp } });
    expectStatus(r, 200);
    ctx.customer = { token: r.body.data.accessToken, refresh: r.body.data.refreshToken, id: r.body.data.user.id };
  });
  await step('register under-18 helper is rejected (FR-ACC-07)', async () => {
    const young = new Date(Date.now() - 17 * 365.25 * 86400000).toISOString().slice(0, 10);
    const r = await call('POST', '/auth/register', { body: { role: 'helper', name: 'Too Young', phone: `98${rnd()}`, password: 'Smoke@12345', dateOfBirth: young, serviceAreas: ['Lalitpur'], skills: ['errands'] } });
    expectStatus(r, 400);
    expect(r.body.error.code === 'UNDERAGE_HELPER', r.body.error.code);
  });
  await step('register helper with service area, skills and date of birth', async () => {
    const r = await call('POST', '/auth/register', { body: { role: 'helper', name: 'Smoke Helper', phone: helperPhone, password: 'Smoke@12345', dateOfBirth: dob, serviceAreas: ['Lalitpur'], skills: ['errands', 'child_care'] } });
    expectStatus(r, 201);
    ctx.helperOtp = r.body.data.devOtp;
  });
  await step('verify helper OTP', async () => {
    const r = await call('POST', '/auth/verify-otp', { body: { phone: helperPhone, code: ctx.helperOtp } });
    expectStatus(r, 200);
    ctx.helper = { token: r.body.data.accessToken, id: r.body.data.user.id };
  });
  await step('login with phone + password', async () => {
    const r = await call('POST', '/auth/login', { body: { phone: customerPhone, password: 'Smoke@12345' } });
    expectStatus(r, 200);
    ctx.customer.token = r.body.data.accessToken;
  });
  await step('login with OTP (helper)', async () => {
    const q = await call('POST', '/auth/login-otp/request', { body: { phone: helperPhone } });
    expectStatus(q, 200);
    const v = await call('POST', '/auth/login-otp/verify', { body: { phone: helperPhone, code: q.body.data.devOtp } });
    expectStatus(v, 200);
    ctx.helper.token = v.body.data.accessToken;
  });
  await step('refresh token rotation (old token then rejected)', async () => {
    const r1 = await call('POST', '/auth/refresh', { body: { refreshToken: ctx.customer.refresh } });
    expectStatus(r1, 200);
    const r2 = await call('POST', '/auth/refresh', { body: { refreshToken: ctx.customer.refresh } });
    expectStatus(r2, 401);
    const r3 = await call('POST', '/auth/login', { body: { phone: customerPhone, password: 'Smoke@12345' } });
    ctx.customer.token = r3.body.data.accessToken;
  });
  await step('helper without badge is blocked from a task (locked) after posting', async () => {
    const t = await call('POST', '/tasks', { token: ctx.customer.token, body: { category: 'errands', description: 'Collect a parcel from the courier office', scheduledAt: when(2), area: 'Lalitpur', address: 'Pulchowk, house 12', budget: 600 } });
    expectStatus(t, 201);
    ctx.task = t.body.data;
    const p = await call('POST', `/tasks/${ctx.task.id}/proposals`, { token: ctx.helper.token, body: { price: 550, message: 'I can do it' } });
    expectStatus(p, 403);
    expect(p.body.error.code === 'BADGES_REQUIRED', p.body.error.code);
  });
  await step('helper uploads identity document + selfie', async () => {
    const form = new FormData();
    form.append('type', 'identity');
    form.append('labels', 'citizenship_front,selfie');
    form.append('files', new Blob([PNG], { type: 'image/png' }), 'front.png');
    form.append('files', new Blob([PNG], { type: 'image/png' }), 'selfie.png');
    const r = await call('POST', '/verification', { token: ctx.helper.token, form });
    expectStatus(r, 201);
    ctx.item = r.body.data;
  });
  await step('another user cannot download the document, owner can', async () => {
    const other = await call('GET', ctx.item.files[0].url.replace('/api/v1', ''), { token: ctx.customer.token });
    expectStatus(other, 403);
    const own = await fetch(`${baseUrl}${ctx.item.files[0].url.replace('/api/v1', '')}`, { headers: { Authorization: `Bearer ${ctx.helper.token}` } });
    expect(own.status === 200, `owner got ${own.status}`);
  });
  await step('admin logs in', async () => {
    const r = await call('POST', '/auth/login', { body: { phone: adminPhone, password: adminPassword } });
    expectStatus(r, 200);
    ctx.admin = { token: r.body.data.accessToken };
  });
  await step('admin rejects without reason (400), then approves identity', async () => {
    expectStatus(await call('POST', `/admin/verifications/${ctx.item.id}/reject`, { token: ctx.admin.token, body: {} }), 400);
    expectStatus(await call('POST', `/admin/verifications/${ctx.item.id}/approve`, { token: ctx.admin.token }), 200);
  });
  await step('helper profile shows the Identity badge', async () => {
    const r = await call('GET', '/helpers/me', { token: ctx.helper.token });
    expectStatus(r, 200);
    expect(r.body.data.badges.identity === true && r.body.data.verifiedCount === 1, 'identity badge missing');
  });
  await step('helper feed shows the task unlocked, address hidden', async () => {
    const r = await call('GET', '/tasks/open', { token: ctx.helper.token });
    expectStatus(r, 200);
    const t = r.body.data.find((x) => x.id === ctx.task.id);
    expect(t && t.locked === false, 'task missing or locked');
    expect(t.address === undefined, 'address leaked before booking');
  });
  await step('helper sends a proposal (and a duplicate is rejected)', async () => {
    const p = await call('POST', `/tasks/${ctx.task.id}/proposals`, { token: ctx.helper.token, body: { price: 600, message: 'Happy to help' } });
    expectStatus(p, 201);
    ctx.proposal = p.body.data;
    expectStatus(await call('POST', `/tasks/${ctx.task.id}/proposals`, { token: ctx.helper.token, body: { price: 500 } }), 409);
  });
  await step('customer sees the proposal with helper card, no phone yet', async () => {
    const r = await call('GET', `/tasks/${ctx.task.id}/proposals?sort=price`, { token: ctx.customer.token });
    expectStatus(r, 200);
    expect(r.body.data.length === 1 && r.body.data[0].helper.badges.identity === true, 'proposal card wrong');
    expect(r.body.data[0].helper.phone === undefined, 'phone leaked before booking');
  });
  await step('chat before booking (customer -> helper, helper reads)', async () => {
    expectStatus(await call('POST', `/tasks/${ctx.task.id}/messages`, { token: ctx.customer.token, body: { to: ctx.helper.id, text: 'Can you come at 10?' } }), 201);
    const l = await call('GET', `/tasks/${ctx.task.id}/messages?with=${ctx.customer.id}`, { token: ctx.helper.token });
    expectStatus(l, 200);
    expect(l.body.data[0].text === 'Can you come at 10?', 'message not received');
    expectStatus(await call('POST', '/messages/read', { token: ctx.helper.token, body: { taskId: ctx.task.id, with: ctx.customer.id } }), 200);
  });
  await step('customer accepts the proposal -> booking + payment (600 = 60/540)', async () => {
    const r = await call('POST', `/proposals/${ctx.proposal.id}/accept`, { token: ctx.customer.token });
    expectStatus(r, 200);
    ctx.booking = r.body.data.booking;
    const pay = ctx.booking.payment;
    expect(ctx.booking.status === 'accepted' && pay.commissionAmount === 60 && pay.helperPayout === 540, `payment ${JSON.stringify(pay)}`);
    const again = await call('POST', `/proposals/${ctx.proposal.id}/accept`, { token: ctx.customer.token });
    expect(again.status === 200 && again.body.data.idempotent === true, 'accept not idempotent');
  });
  await step('address and phone are now visible to the helper', async () => {
    const r = await call('GET', `/bookings/${ctx.booking.id}`, { token: ctx.helper.token });
    expectStatus(r, 200);
    expect(r.body.data.task.address === 'Pulchowk, house 12' && r.body.data.customer.phone === `+977${customerPhone}`, 'contact details missing');
  });
  await step('illegal status jump is rejected (409)', async () => {
    const r = await call('POST', `/bookings/${ctx.booking.id}/status`, { token: ctx.helper.token, body: { status: 'completed' } });
    expectStatus(r, 409);
  });
  for (const s of ['on_the_way', 'checked_in', 'in_progress']) {
    await step(`helper updates status -> ${s}`, async () => expectStatus(await call('POST', `/bookings/${ctx.booking.id}/status`, { token: ctx.helper.token, body: { status: s } }), 200));
  }
  await step('helper adds a note and a proof photo', async () => {
    expectStatus(await call('POST', `/bookings/${ctx.booking.id}/notes`, { token: ctx.helper.token, body: { text: 'Parcel collected' } }), 200);
    const form = new FormData();
    form.append('photo', new Blob([PNG], { type: 'image/png' }), 'proof.png');
    expectStatus(await call('POST', `/bookings/${ctx.booking.id}/proof`, { token: ctx.helper.token, form }), 200);
  });
  await step('helper marks completed', async () => {
    const r = await call('POST', `/bookings/${ctx.booking.id}/status`, { token: ctx.helper.token, body: { status: 'completed' } });
    expectStatus(r, 200);
    expect(r.body.data.statusHistory.length === 5, 'history not appended');
  });
  await step('customer chooses mobile wallet; helper marks payment received', async () => {
    expectStatus(await call('PATCH', `/bookings/${ctx.booking.id}/payment-method`, { token: ctx.customer.token, body: { method: 'mobile_wallet', walletProvider: 'esewa' } }), 200);
    const r = await call('POST', `/bookings/${ctx.booking.id}/payment/received`, { token: ctx.helper.token });
    expectStatus(r, 200);
    expect(r.body.data.payment.status === 'paid', 'payment not paid');
  });
  await step('customer confirms completion', async () => {
    const r = await call('POST', `/bookings/${ctx.booking.id}/confirm`, { token: ctx.customer.token });
    expectStatus(r, 200);
    expect(r.body.data.status === 'confirmed', r.body.data.status);
  });
  await step('customer reviews the helper (rating recomputed)', async () => {
    const r = await call('POST', `/bookings/${ctx.booking.id}/review`, { token: ctx.customer.token, body: { rating: 5, comment: 'Quick and reliable' } });
    expectStatus(r, 201);
    expect(r.body.data.helperRating.ratingAverage === 5, 'rating not recomputed');
    expectStatus(await call('POST', `/bookings/${ctx.booking.id}/review`, { token: ctx.customer.token, body: { rating: 1 } }), 409);
  });
  await step('helper rates the customer privately', async () => expectStatus(await call('POST', `/bookings/${ctx.booking.id}/rate-customer`, { token: ctx.helper.token, body: { rating: 5 } }), 201));
  await step('receipt, history and completed-tasks counter', async () => {
    const rc = await call('GET', `/bookings/${ctx.booking.id}/receipt`, { token: ctx.customer.token });
    expectStatus(rc, 200);
    expect(rc.body.data.helperPayout === 540, 'receipt payout');
    const h = await call('GET', '/payments/history', { token: ctx.helper.token });
    expectStatus(h, 200);
    expect(h.body.data.totals.allTime === 540 && h.body.data.last7Days.length === 7, `history ${JSON.stringify(h.body.data.totals)}`);
    const pr = await call('GET', `/helpers/${ctx.helper.id}`, { token: ctx.customer.token });
    expect(pr.body.data.completedTasks === 1 && pr.body.data.disclaimer.includes('not a safety guarantee'), 'helper profile');
  });
  await step('notifications exist and can be marked read', async () => {
    const c = await call('GET', '/notifications/unread-count', { token: ctx.customer.token });
    expect(c.body.data.count > 0, 'no notifications');
    expectStatus(await call('POST', '/notifications/read-all', { token: ctx.customer.token }), 200);
  });
  await step('customer cannot reach admin endpoints (403); anonymous gets 401', async () => {
    expectStatus(await call('GET', '/admin/dashboard', { token: ctx.customer.token }), 403);
    expectStatus(await call('GET', '/admin/dashboard'), 401);
  });
  await step('admin dashboard, settings range check (0.20 rejected)', async () => {
    const d = await call('GET', '/admin/dashboard', { token: ctx.admin.token });
    expectStatus(d, 200);
    expect(d.body.data.commissionTotal >= 60, 'commission total');
    expectStatus(await call('PATCH', '/admin/settings', { token: ctx.admin.token, body: { commissionRate: 0.2 } }), 400);
  });

  const failed = results.filter((r) => !r.ok);
  log(`\n${results.length - failed.length}/${results.length} steps passed${failed.length ? `, ${failed.length} FAILED` : ''}.`);
  return { results, failed };
}

async function main() {
  require('dotenv').config({ quiet: true });
  if (process.argv.includes('--memory')) {
    const os = require('os');
    const path = require('path');
    const crypto = require('crypto');
    Object.assign(process.env, {
      NODE_ENV: 'test', PORT: '0', MONGODB_URI: 'mongodb://in-memory', OTP_DEV_MODE: 'true', BCRYPT_COST: '4',
      JWT_ACCESS_SECRET: crypto.randomBytes(24).toString('hex'), JWT_REFRESH_SECRET: crypto.randomBytes(24).toString('hex'),
      UPLOAD_DIR: path.join(os.tmpdir(), `sahayogi-smoke-${process.pid}`),
    });
    const { MongoMemoryServer } = require('mongodb-memory-server');
    const mongoose = require('mongoose');
    const http = require('http');
    console.log('Starting in-memory MongoDB (first run downloads the mongod binary)...');
    const mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri(), { dbName: 'smoke' });
    await Promise.all(Object.values(require('../src/models')).map((m) => m.init()));
    require('../src/utils/files').ensureUploadDirs();
    await require('../src/services/authService').ensureAdmin();
    const server = http.createServer(require('../src/app').createApp());
    await new Promise((r) => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}/api/v1`;
    const { failed } = await runSmoke(base, { adminPhone: process.env.ADMIN_PHONE || '+9779800000000', adminPassword: process.env.ADMIN_PASSWORD || 'Admin@12345' });
    await new Promise((r) => server.close(r));
    await mongoose.disconnect();
    await mongod.stop();
    process.exit(failed.length ? 1 : 0);
  }
  const base = process.env.BASE_URL || `http://localhost:${process.env.PORT || 5000}/api/v1`;
  console.log(`Smoke test against ${base}`);
  const { failed } = await runSmoke(base, { adminPhone: process.env.ADMIN_PHONE, adminPassword: process.env.ADMIN_PASSWORD });
  process.exit(failed.length ? 1 : 0);
}

module.exports = { runSmoke };

if (require.main === module) main().catch((err) => { console.error(err); process.exit(1); });
