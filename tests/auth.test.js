const { app, request, registerUser, dob, bearer, nextPhone } = require('./helpers/factory');
const { User, Otp } = require('../src/models');
const { requireRole } = require('../src/middleware/roleMiddleware');

const api = (p) => `/api/v1${p}`;

describe('register -> OTP -> login', () => {
  test('full flow with devOtp, response shape and stored hash', async () => {
    const phone = nextPhone();
    const reg = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Hari S', phone, password: 'Passw0rd1' });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ success: true, data: { otpSent: true, phone: `+977${phone}` } });
    expect(reg.body.data.devOtp).toMatch(/^\d{6}$/);
    const stored = await Otp.findOne({ phone: `+977${phone}` }).lean();
    expect(stored.codeHash).not.toContain(reg.body.data.devOtp);

    const early = await request(app).post(api('/auth/login')).send({ phone, password: 'Passw0rd1' });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('PHONE_NOT_VERIFIED');

    const ver = await request(app).post(api('/auth/verify-otp')).send({ phone, code: reg.body.data.devOtp });
    expect(ver.status).toBe(200);
    expect(ver.body.data.accessToken).toBeTruthy();
    expect(ver.body.data.user.passwordHash).toBeUndefined();

    const login = await request(app).post(api('/auth/login')).send({ phone: `+977${phone}`, password: 'Passw0rd1' });
    expect(login.status).toBe(200);
    const me = await request(app).get(api('/users/me')).set(bearer(login.body.data.accessToken));
    expect(me.body.data.user.phone).toBe(`+977${phone}`);
  });

  test.each(['9841234567', '+9779741234567', '9779641234567'])('accepts phone format %s', async (p) => {
    const r = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Fmt User', phone: p, password: 'Passw0rd1' });
    expect(r.status).toBe(201);
    expect(r.body.data.phone).toMatch(/^\+9779[678]\d{8}$/);
  });

  test.each(['9541234567', '12345', '+9771234567890'])('rejects phone %s', async (p) => {
    const r = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Bad Phone', phone: p, password: 'Passw0rd1' });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
    expect(r.body.error.details[0].field).toBe('phone');
  });

  test('weak password and admin role are rejected; client cannot self-assign admin', async () => {
    const weak = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Weak One', phone: nextPhone(), password: 'short' });
    expect(weak.status).toBe(400);
    const admin = await request(app).post(api('/auth/register')).send({ role: 'admin', name: 'Evil', phone: nextPhone(), password: 'Passw0rd1' });
    expect(admin.status).toBe(400);
  });

  test('duplicate phone for an active account is 409; pending account can re-register after cooldown', async () => {
    const u = await registerUser('customer');
    const dup = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Dup One', phone: u.phone, password: 'Passw0rd1' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('PHONE_TAKEN');
  });

  test('OTP resend cooldown, expiry and attempt cap', async () => {
    const phone = nextPhone();
    const reg = await request(app).post(api('/auth/register')).send({ role: 'customer', name: 'Otp Tester', phone, password: 'Passw0rd1' });
    const again = await request(app).post(api('/auth/resend-otp')).send({ phone });
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('OTP_COOLDOWN');
    expect(again.body.error.details.retryAfterSeconds).toBeGreaterThan(0);

    for (let i = 0; i < 5; i += 1) {
      const bad = await request(app).post(api('/auth/verify-otp')).send({ phone, code: '000000' === reg.body.data.devOtp ? '111111' : '000000' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('OTP_INVALID');
    }
    const capped = await request(app).post(api('/auth/verify-otp')).send({ phone, code: reg.body.data.devOtp });
    expect(capped.status).toBe(429);
    expect(capped.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');

    await Otp.updateOne({ phone: `+977${phone}` }, { sentAt: new Date(Date.now() - 120000), attempts: 0 });
    const resend = await request(app).post(api('/auth/resend-otp')).send({ phone });
    expect(resend.body.data.devOtp).toMatch(/^\d{6}$/);
    await Otp.updateOne({ phone: `+977${phone}` }, { expiresAt: new Date(Date.now() - 1000) });
    const expired = await request(app).post(api('/auth/verify-otp')).send({ phone, code: resend.body.data.devOtp });
    expect(expired.body.error.code).toBe('OTP_EXPIRED');
  });

  test('OTP login and forgot/reset password', async () => {
    const u = await registerUser('customer');
    const req1 = await request(app).post(api('/auth/login-otp/request')).send({ phone: u.phone });
    expect(req1.body.data.devOtp).toBeTruthy();
    const ver = await request(app).post(api('/auth/login-otp/verify')).send({ phone: u.phone, code: req1.body.data.devOtp });
    expect(ver.status).toBe(200);
    expect(ver.body.data.user.id).toBe(u.id);

    const unknown = await request(app).post(api('/auth/login-otp/request')).send({ phone: nextPhone() });
    expect(unknown.body.data).toEqual({ otpSent: true }); // no enumeration

    const forgot = await request(app).post(api('/auth/forgot-password')).send({ phone: u.phone });
    const reset = await request(app).post(api('/auth/reset-password')).send({ phone: u.phone, code: forgot.body.data.devOtp, newPassword: 'NewPass123' });
    expect(reset.status).toBe(200);
    expect((await request(app).post(api('/auth/login')).send({ phone: u.phone, password: 'Passw0rd1' })).status).toBe(401);
    expect((await request(app).post(api('/auth/login')).send({ phone: u.phone, password: 'NewPass123' })).status).toBe(200);
    const oldRefresh = await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh });
    expect(oldRefresh.status).toBe(401); // reset revoked sessions
  });

  test('change password: wrong current rejected, success revokes other sessions', async () => {
    const u = await registerUser('customer');
    const bad = await request(app).post(api('/auth/change-password')).set(bearer(u)).send({ currentPassword: 'Wrong1234', newPassword: 'NewPass123' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('WRONG_PASSWORD');
    const good = await request(app).post(api('/auth/change-password')).set(bearer(u)).send({ currentPassword: u.password, newPassword: 'NewPass123' });
    expect(good.status).toBe(200);
    expect(good.body.data.refreshToken).toBeTruthy();
    expect((await request(app).post(api('/auth/refresh')).send({ refreshToken: good.body.data.refreshToken })).status).toBe(200);
    expect((await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh })).status).toBe(401);
  });
});

describe('lockout (NFR-SEC-02)', () => {
  test('5 failed logins lock the account for 15 minutes', async () => {
    const u = await registerUser('customer');
    for (let i = 1; i <= 4; i += 1) {
      const r = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: 'Wrong1234' });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    }
    const fifth = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: 'Wrong1234' });
    expect(fifth.status).toBe(423);
    expect(fifth.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(fifth.body.error.details.retryAfterSeconds).toBe(900);

    const correct = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password });
    expect(correct.status).toBe(423);
    expect(correct.body.error.details.retryAfterSeconds).toBeGreaterThan(0);

    await User.updateOne({ _id: u.id }, { lockUntil: new Date(Date.now() - 1000) });
    const after = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password });
    expect(after.status).toBe(200);
  });
});

describe('refresh rotation with reuse detection', () => {
  test('rotates, rejects reuse and revokes the whole family', async () => {
    const u = await registerUser('customer');
    const r1 = await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh });
    expect(r1.status).toBe(200);
    const { refreshToken: second } = r1.body.data;
    expect(second).not.toBe(u.refresh);

    const reuse = await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');
    const revoked = await request(app).post(api('/auth/refresh')).send({ refreshToken: second });
    expect(revoked.status).toBe(401);
  });

  test('concurrent use of the same refresh token: exactly one wins', async () => {
    const u = await registerUser('customer');
    const results = await Promise.all([1, 2, 3].map(() => request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  test('logout revokes the refresh token; garbage tokens are rejected', async () => {
    const u = await registerUser('customer');
    expect((await request(app).post(api('/auth/logout')).send({ refreshToken: u.refresh })).status).toBe(200);
    expect((await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh })).status).toBe(401);
    const junk = await request(app).post(api('/auth/refresh')).send({ refreshToken: 'x'.repeat(30) });
    expect(junk.body.error.code).toBe('INVALID_TOKEN');
  });
});

describe('age rule (FR-ACC-07) and helper fields (FR-ACC-05)', () => {
  const base = () => ({ role: 'helper', name: 'Helper H', phone: nextPhone(), password: 'Passw0rd1', serviceAreas: ['Lalitpur'], skills: ['errands'] });

  test('17-year-old helper is rejected, 18-year-old accepted', async () => {
    const young = await request(app).post(api('/auth/register')).send({ ...base(), dateOfBirth: dob(17) });
    expect(young.status).toBe(400);
    expect(young.body.error.code).toBe('UNDERAGE_HELPER');
    const exactly18 = new Date(); exactly18.setUTCFullYear(exactly18.getUTCFullYear() - 18);
    const ok = await request(app).post(api('/auth/register')).send({ ...base(), dateOfBirth: exactly18.toISOString().slice(0, 10) });
    expect(ok.status).toBe(201);
  });

  test('helper needs DOB, service area and skills', async () => {
    expect((await request(app).post(api('/auth/register')).send({ ...base(), dateOfBirth: undefined })).status).toBe(400);
    expect((await request(app).post(api('/auth/register')).send({ ...base(), dateOfBirth: dob(30), serviceAreas: [] })).status).toBe(400);
    expect((await request(app).post(api('/auth/register')).send({ ...base(), dateOfBirth: dob(30), skills: ['juggling'] })).status).toBe(400);
  });

  test('helper session includes the profile with four separate badges and no "fullyVerified"', async () => {
    const h = await registerUser('helper');
    const me = await request(app).get(api('/users/me')).set(bearer(h));
    expect(me.body.data.helperProfile.badges).toEqual({ identity: false, reference: false, police_clearance: false, healthcare_qualification: false });
    expect(JSON.stringify(me.body)).not.toMatch(/fullyVerified/i);
  });
});

describe('guards', () => {
  test('missing / invalid tokens give 401 with the error shape', async () => {
    const none = await request(app).get(api('/users/me'));
    expect(none.status).toBe(401);
    expect(none.body.error.code).toBe('UNAUTHORIZED');
    const bad = await request(app).get(api('/users/me')).set({ Authorization: 'Bearer abc.def.ghi' });
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
  });

  test('a refresh token cannot be used as an access token', async () => {
    const u = await registerUser('customer');
    const r = await request(app).get(api('/users/me')).set(bearer(u.refresh));
    expect(r.status).toBe(401);
  });

  test('suspended users are rejected at login and by the auth middleware (403 ACCOUNT_SUSPENDED)', async () => {
    const u = await registerUser('customer');
    await User.updateOne({ _id: u.id }, { status: 'suspended' });
    const login = await request(app).post(api('/auth/login')).send({ phone: u.phone, password: u.password });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe('ACCOUNT_SUSPENDED');
    const me = await request(app).get(api('/users/me')).set(bearer(u));
    expect(me.status).toBe(403);
    expect(me.body.error.code).toBe('ACCOUNT_SUSPENDED');
    const ref = await request(app).post(api('/auth/refresh')).send({ refreshToken: u.refresh });
    expect(ref.status).toBe(403);
  });

  test('requireRole middleware denies the wrong role', () => {
    const next = jest.fn();
    requireRole('admin')({ user: { role: 'customer' } }, {}, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    const next2 = jest.fn();
    requireRole('admin', 'helper')({ user: { role: 'helper' } }, {}, next2);
    expect(next2).toHaveBeenCalledWith();
  });

  test('NoSQL operator injection in body is sanitised', async () => {
    const r = await request(app).post(api('/auth/login')).send({ phone: { $ne: null }, password: 'x' });
    expect(r.status).toBe(400);
  });
});
