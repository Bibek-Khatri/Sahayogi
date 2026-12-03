const { app, request, nextPhone } = require('./helpers/factory');

const api = (p) => `/api/v1${p}`;
let errSpy;
beforeAll(() => { process.env.ENABLE_RATE_LIMITS = 'true'; errSpy = jest.spyOn(console, 'error'); });
afterAll(() => { delete process.env.ENABLE_RATE_LIMITS; errSpy.mockRestore(); });

describe('rate limits (global 300/15min, auth 20/15min, OTP 5/10min per phone)', () => {
  test('OTP limiter is keyed by phone: 5 requests pass, the 6th is 429 in the error shape; other phones are unaffected', async () => {
    const phone = nextPhone();
    const results = [];
    for (let i = 0; i < 6; i += 1) results.push(await request(app).post(api('/auth/login-otp/request')).send({ phone }));
    expect(results.slice(0, 5).every((r) => r.status === 200)).toBe(true);
    expect(results[5].status).toBe(429);
    expect(results[5].body).toEqual({ success: false, error: { code: 'RATE_LIMITED', message: expect.any(String), details: [] } });
    expect(results[5].headers['ratelimit']).toBeDefined(); // standard draft-7 headers
    expect(results[0].headers['x-ratelimit-limit']).toBeUndefined(); // legacy headers are off
    const other = await request(app).post(api('/auth/login-otp/request')).send({ phone: nextPhone() });
    expect(other.status).toBe(200);
    const formatted = await request(app).post(api('/auth/login-otp/request')).send({ phone: `+977${phone}` });
    expect(formatted.status).toBe(429); // same number in another format shares the counter
  });

  test('auth limiter stops the 21st auth request from one client', async () => {
    let last;
    let firstBlocked = 0;
    for (let i = 1; i <= 25; i += 1) {
      last = await request(app).post(api('/auth/login')).send({ phone: nextPhone(), password: 'Wrong1234' });
      if (last.status === 429 && !firstBlocked) firstBlocked = i;
    }
    expect(firstBlocked).toBeGreaterThan(10); // earlier OTP calls already used part of the budget
    expect(firstBlocked).toBeLessThanOrEqual(21);
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });

  test('global limiter blocks after 300 requests per window', async () => {
    let blocked = null;
    for (let i = 1; i <= 310 && !blocked; i += 1) {
      const r = await request(app).get('/health');
      if (r.status === 429) blocked = { i, body: r.body };
    }
    expect(blocked).not.toBeNull();
    expect(blocked.i).toBeLessThanOrEqual(301);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  test('the limiters never print console.error (no express-rate-limit validation warnings)', () => {
    expect(errSpy).not.toHaveBeenCalled();
  });
});
