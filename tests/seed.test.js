const { app, request, bearer, clearDb } = require('./helpers/factory');
const M = require('../src/models');
const { seed, CREDENTIALS } = require('../scripts/seed');
const { BOOKING_STATUSES, NOTIFICATION_TYPES } = require('../src/config/constants');

const api = (p) => `/api/v1${p}`;
const counts = async () => Object.fromEntries(await Promise.all(Object.entries(M).map(async ([k, m]) => [k, await m.countDocuments()])));

describe('seed (SPEC section 14)', () => {
  beforeAll(async () => { await clearDb(); });

  test('creates the demo data; running it again duplicates nothing', async () => {
    const first = await seed();
    expect(first.skipped).toBe(false);
    const c1 = await counts();
    const second = await seed();
    expect(second.skipped).toBe(true);
    expect(await counts()).toEqual(c1);
    expect(c1.User).toBe(7);
    expect(c1.HelperProfile).toBe(4);
  });

  test('has a booking in every lifecycle status, each with a payment; pending and rejected verification items; two complaints; a chat', async () => {
    const statuses = new Set((await M.Booking.find().lean()).map((b) => b.status));
    expect([...statuses].sort()).toEqual([...BOOKING_STATUSES].sort());
    expect(await M.Payment.countDocuments()).toBe(await M.Booking.countDocuments());
    expect((await M.Payment.find({ status: 'paid' }).lean()).every((p) => p.commissionAmount + p.helperPayout === p.agreedPrice)).toBe(true);
    expect(await M.VerificationItem.countDocuments({ status: 'pending' })).toBe(1);
    expect(await M.VerificationItem.countDocuments({ status: 'rejected' })).toBe(1);
    expect(await M.Complaint.countDocuments()).toBe(2);
    expect(await M.Message.countDocuments()).toBe(4);
    expect(await M.Task.countDocuments({ status: 'open' })).toBe(6);
    expect(await M.Task.exists({ title: 'Elder care visit', budget: 600, area: 'Lalitpur' })).toBeTruthy();
    const proposalStatuses = new Set((await M.Proposal.find().lean()).map((p) => p.status));
    ['sent', 'shortlisted', 'accepted', 'declined', 'withdrawn'].forEach((s) => expect(proposalStatuses.has(s)).toBe(true));
    expect(await M.Review.countDocuments({ direction: 'customer_to_helper' })).toBe(3);
    expect(await M.Review.countDocuments({ direction: 'helper_to_customer' })).toBe(1);
    expect(new Set((await M.Notification.find().lean()).map((n) => n.type)).size).toBeGreaterThanOrEqual(9);
    NOTIFICATION_TYPES.forEach((t) => expect(typeof t).toBe('string'));
  });

  test('helper badges match the spec (Maya 4, Sita 2, Anita 3, Ram 0) and every demo account can log in', async () => {
    const badgeCount = async (phone) => {
      const u = await M.User.findOne({ phone });
      const p = await M.HelperProfile.findOne({ user: u.id }).lean();
      return Object.values(p.badges).filter(Boolean).length;
    };
    expect(await Promise.all(['+9779833333333', '+9779844444444', '+9779855555555', '+9779866666666'].map(badgeCount))).toEqual([4, 2, 3, 0]);
    for (const [, , phone, password] of CREDENTIALS) {
      const r = await request(app).post(api('/auth/login')).send({ phone, password: phone === '+9779800000000' ? 'Admin@12345' : password });
      expect([phone, r.status]).toEqual([phone, 200]);
    }
  });

  test('demo experience: Ram sees locked tasks, Hari sees proposals, Maya sees an unlocked elder-care task', async () => {
    const login = async (phone, password = 'Demo@12345') => (await request(app).post(api('/auth/login')).send({ phone, password })).body.data;
    const ram = await login('+9779866666666'); const maya = await login('+9779833333333'); const hari = await login('+9779811111111');
    const ramFeed = await request(app).get(api('/tasks/open')).set(bearer(ram.accessToken));
    expect(ramFeed.body.data.length).toBeGreaterThan(0);
    expect(ramFeed.body.data.every((t) => t.locked)).toBe(true);
    const mayaFeed = await request(app).get(api('/tasks/open')).set(bearer(maya.accessToken));
    expect(mayaFeed.body.data.find((t) => t.title === 'Elder care visit')).toMatchObject({ locked: false, hasProposed: true });
    const tasks = await request(app).get(api('/tasks/mine?status=open')).set(bearer(hari.accessToken));
    const elder = tasks.body.data.find((t) => t.title === 'Elder care visit');
    const props = await request(app).get(api(`/tasks/${elder.id}/proposals?sort=price`)).set(bearer(hari.accessToken));
    expect(props.body.data.map((p) => p.status)).toEqual(['sent', 'shortlisted']);
    expect((await request(app).get(api('/payments/history')).set(bearer(maya.accessToken))).body.data.totals.allTime).toBeGreaterThan(0);
    expect((await request(app).get(api('/conversations')).set(bearer(hari.accessToken))).body.data[0].unreadCount).toBe(1);
  });
});
