const { app, request, registerUser, makeAdmin, makeHelper, createTask, propose, bearer, bookedFlow, walkTo, setSettings, clearDb } = require('./helpers/factory');
const { Payment, Booking, Review, HelperProfile, Notification } = require('../src/models');

const api = (p) => `/api/v1${p}`;
beforeEach(clearDb);
afterEach(() => setSettings({ commissionRate: 0.1 }));

const received = (h, id) => request(app).post(api(`/bookings/${id}/payment/received`)).set(bearer(h));
const method = (c, id, body) => request(app).patch(api(`/bookings/${id}/payment-method`)).set(bearer(c)).send(body);
const finish = async (f) => { await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']); return request(app).post(api(`/bookings/${f.booking.id}/confirm`)).set(bearer(f.c)); };

describe('commission from Settings (BR-02/03)', () => {
  test.each([[0.1, 60, 540], [0.15, 90, 510]])('NPR 600 at %s -> commission %i, helper payout %i', async (rate, commission, payout) => {
    await setSettings({ commissionRate: rate });
    const { booking } = await bookedFlow({}, 600);
    expect(booking.payment).toMatchObject({ agreedPrice: 600, commissionRate: rate, commissionAmount: commission, helperPayout: payout, status: 'pending', method: 'cash' });
    expect((await Payment.findOne({ booking: booking.id })).commissionAmount).toBe(commission);
  });
});

describe('payment method (FR-PAY-02)', () => {
  test('customer picks cash or mobile wallet with a provider; helper cannot; invalid rejected', async () => {
    const { c, h, booking } = await bookedFlow();
    const w = await method(c, booking.id, { method: 'mobile_wallet', walletProvider: 'esewa' });
    expect(w.status).toBe(200);
    expect(w.body.data.payment).toMatchObject({ method: 'mobile_wallet', walletProvider: 'esewa' });
    expect((await method(c, booking.id, { method: 'mobile_wallet' })).status).toBe(400);
    expect((await method(c, booking.id, { method: 'bitcoin' })).status).toBe(400);
    expect((await method(c, booking.id, { method: 'mobile_wallet', walletProvider: 'paypal' })).status).toBe(400);
    expect((await method(h, booking.id, { method: 'cash' })).status).toBe(403);
    const cash = await method(c, booking.id, { method: 'cash', walletProvider: 'khalti' });
    expect(cash.body.data.payment).toMatchObject({ method: 'cash', walletProvider: null });
    const stranger = await registerUser('customer');
    expect((await method(stranger, booking.id, { method: 'cash' })).status).toBe(404);
  });

  test('cannot change after paid or on a cancelled booking', async () => {
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in']);
    await received(f.h, f.booking.id);
    expect((await method(f.c, f.booking.id, { method: 'cash' })).body.error.code).toBe('INVALID_STATE');
    const g = await bookedFlow();
    await request(app).post(api(`/bookings/${g.booking.id}/cancel`)).set(bearer(g.c)).send({ reason: 'No longer needed' });
    expect((await method(g.c, g.booking.id, { method: 'cash' })).body.error.code).toBe('BOOKING_CANCELLED');
  });
});

describe('payment received (FR-PAY-03)', () => {
  test('too early before check-in; allowed from check-in; notifies customer; idempotent; customer 403', async () => {
    const { c, h, booking } = await bookedFlow();
    const early = await received(h, booking.id);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('TOO_EARLY');
    await walkTo(h, booking.id, ['checked_in']);
    expect((await received(c, booking.id)).status).toBe(403);
    const r = await received(h, booking.id);
    expect(r.status).toBe(200);
    expect(r.body.data.payment.status).toBe('paid');
    expect(r.body.data.payment.paidAt).toBeTruthy();
    const paidAt = (await Payment.findOne({ booking: booking.id })).paidAt;
    expect((await received(h, booking.id)).status).toBe(200);
    expect((await Payment.findOne({ booking: booking.id })).paidAt).toEqual(paidAt);
    expect(await Notification.countDocuments({ user: c.id, type: 'payment_received' })).toBe(1);
    const other = await registerUser('helper');
    expect((await received(other, booking.id)).status).toBe(404);
  });

  test('never on a cancelled booking; concurrent calls notify once', async () => {
    const f = await bookedFlow();
    await request(app).post(api(`/bookings/${f.booking.id}/cancel`)).set(bearer(f.c)).send({ reason: 'Changed plans' });
    expect((await received(f.h, f.booking.id)).body.error.code).toBe('BOOKING_CANCELLED');
    const g = await bookedFlow();
    await walkTo(g.h, g.booking.id, ['checked_in']);
    await Promise.all([1, 2, 3].map(() => received(g.h, g.booking.id)));
    expect(await Notification.countDocuments({ user: g.c.id, type: 'payment_received' })).toBe(1);
  });
});

describe('receipt (FR-PAY-05)', () => {
  test('available once paid or confirmed; no contact details; parties and admin only', async () => {
    const f = await bookedFlow({}, 600);
    const admin = await makeAdmin();
    const url = api(`/bookings/${f.booking.id}/receipt`);
    expect((await request(app).get(url).set(bearer(f.c))).body.error.code).toBe('RECEIPT_NOT_AVAILABLE');
    await walkTo(f.h, f.booking.id, ['checked_in']);
    await received(f.h, f.booking.id);
    const r = await request(app).get(url).set(bearer(f.c));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ currency: 'NPR', agreedPrice: 600, commissionAmount: 60, helperPayout: 540, paymentStatus: 'paid', method: 'cash' });
    expect(r.body.data.receiptNumber).toBe(f.booking.payment.receiptNumber);
    expect(r.body.data.service.title).toBe('Errands');
    expect(JSON.stringify(r.body)).not.toMatch(/phone|address|Pulchowk/);
    expect((await request(app).get(url).set(bearer(f.h))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(admin))).status).toBe(200);
    expect((await request(app).get(url).set(bearer(await registerUser('customer')))).status).toBe(404);
    const g = await bookedFlow();
    await finish(g); // confirmed but unpaid -> receipt still available
    expect((await request(app).get(api(`/bookings/${g.booking.id}/receipt`)).set(bearer(g.c))).body.data.paymentStatus).toBe('pending');
  });
});

describe('history (FR-PAY-04)', () => {
  test('spending for customers and earnings for helpers with monthly totals and a 7-day series', async () => {
    const c = await registerUser('customer'); const h = await makeHelper();
    const make = async (price) => {
      const t = await createTask(c);
      const p = (await propose(h, t.id, { price })).body.data;
      const b = (await request(app).post(api(`/proposals/${p.id}/accept`)).set(bearer(c))).body.data.booking;
      await walkTo(h, b.id, ['checked_in']);
      await received(h, b.id);
      return b;
    };
    const b1 = await make(600); await make(1000);
    const pending = await createTask(c);
    await propose(h, pending.id, { price: 300 }).then((r) => request(app).post(api(`/proposals/${r.body.data.id}/accept`)).set(bearer(c)));
    const old = await Payment.findOne({ booking: b1.id });
    await Payment.updateOne({ _id: old._id }, { paidAt: new Date(Date.now() - 40 * 86400000) });

    const cust = await request(app).get(api('/payments/history')).set(bearer(c));
    expect(cust.status).toBe(200);
    expect(cust.body.meta).toMatchObject({ page: 1, limit: 20, total: 3 });
    expect(cust.body.data).toMatchObject({ currency: 'NPR', role: 'customer' });
    expect(cust.body.data.totals).toMatchObject({ allTime: 1600, thisMonth: 1000, pending: 300, paidCount: 2 });
    expect(cust.body.data.monthly.reduce((s, m) => s + m.total, 0)).toBe(1600);
    expect(cust.body.data.monthly).toHaveLength(2);
    expect(cust.body.data.last7Days).toHaveLength(7);
    expect(cust.body.data.last7Days.reduce((s, d) => s + d.total, 0)).toBe(1000);
    expect(cust.body.data.last7Days[6].total).toBe(1000);
    expect(cust.body.data.items).toHaveLength(3);
    expect(cust.body.data.items[0]).toMatchObject({ amount: expect.any(Number), task: { title: 'Errands' }, counterparty: { id: h.id } });

    const help = await request(app).get(api('/payments/history')).set(bearer(h));
    expect(help.body.data.role).toBe('helper');
    expect(help.body.data.totals).toMatchObject({ allTime: 540 + 900, thisMonth: 900, pending: 270 });
    expect(help.body.data.monthly.find((m) => m.total === 900).commission).toBe(100);
    expect(help.body.data.items[0].counterparty.id).toBe(c.id);

    const paged = await request(app).get(api('/payments/history?limit=2&page=2')).set(bearer(c));
    expect(paged.body.data.items).toHaveLength(1);
    expect(paged.body.meta.pages).toBe(2);
    expect((await request(app).get(api('/payments/history')).set(bearer(await makeAdmin()))).status).toBe(403);
    const empty = await request(app).get(api('/payments/history')).set(bearer(await registerUser('customer')));
    expect(empty.body.data.totals).toEqual({ allTime: 0, paidCount: 0, thisMonth: 0, pending: 0 });
    expect(empty.body.data.last7Days.every((d) => d.total === 0)).toBe(true);
  });

  test('void payments (cancelled bookings) are excluded', async () => {
    const f = await bookedFlow();
    await request(app).post(api(`/bookings/${f.booking.id}/cancel`)).set(bearer(f.c)).send({ reason: 'Not needed' });
    const r = await request(app).get(api('/payments/history')).set(bearer(f.c));
    expect(r.body.meta.total).toBe(0);
    expect(r.body.data.totals.pending).toBe(0);
  });
});

describe('reviews (FR-REV-01/02)', () => {
  const review = (u, id, body) => request(app).post(api(`/bookings/${id}/review`)).set(bearer(u)).send(body);

  test('only the booking customer, only after completion; one per booking; validation', async () => {
    const f = await bookedFlow();
    expect((await review(f.c, f.booking.id, { rating: 5 })).body.error.code).toBe('NOT_REVIEWABLE');
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    expect((await review(f.h, f.booking.id, { rating: 5 })).status).toBe(403);
    expect((await review(await registerUser('customer'), f.booking.id, { rating: 5 })).status).toBe(404);
    for (const rating of [0, 6, 4.5, '5', undefined]) expect((await review(f.c, f.booking.id, { rating })).status).toBe(400);
    expect((await review(f.c, f.booking.id, { rating: 5, comment: 'x'.repeat(501) })).status).toBe(400);
    const ok = await review(f.c, f.booking.id, { rating: 4, comment: 'Very helpful', helper: 'x', customer: 'y' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.review).toMatchObject({ rating: 4, comment: 'Very helpful', booking: f.booking.id });
    expect(ok.body.data.helperRating).toEqual({ ratingAverage: 4, ratingCount: 1 });
    const dup = await review(f.c, f.booking.id, { rating: 1 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('REVIEW_EXISTS');
    expect(await Review.countDocuments({ booking: f.booking.id, direction: 'customer_to_helper' })).toBe(1);
  });

  test('concurrent duplicate reviews create one', async () => {
    const f = await bookedFlow();
    await finish(f);
    const rs = await Promise.all([1, 2, 3].map(() => review(f.c, f.booking.id, { rating: 5 })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await HelperProfile.findOne({ user: f.h.id })).ratingCount).toBe(1);
  });

  test('disputed and cancelled bookings cannot be reviewed', async () => {
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await request(app).post(api(`/bookings/${f.booking.id}/report-problem`)).set(bearer(f.c)).send({ reason: 'Not done' });
    expect((await review(f.c, f.booking.id, { rating: 1 })).body.error.code).toBe('NOT_REVIEWABLE');
  });

  test('average and count are recomputed across bookings and shown on profile, proposals and review list', async () => {
    const c = await registerUser('customer'); const h = await makeHelper({ name: 'Maya Sharma' });
    const rate = async (rating) => {
      const t = await createTask(c);
      const p = (await propose(h, t.id)).body.data;
      const b = (await request(app).post(api(`/proposals/${p.id}/accept`)).set(bearer(c))).body.data.booking;
      await walkTo(h, b.id, ['checked_in', 'in_progress', 'completed']);
      return review(c, b.id, { rating, comment: `r${rating}` });
    };
    await rate(5); const second = await rate(4);
    expect(second.body.data.helperRating).toEqual({ ratingAverage: 4.5, ratingCount: 2 });
    await rate(4);
    const prof = await request(app).get(api(`/helpers/${h.id}`)).set(bearer(c));
    expect(prof.body.data).toMatchObject({ ratingAverage: 4.33, ratingCount: 3 });
    expect(prof.body.data.reviews).toHaveLength(3);
    expect(prof.body.data.reviews[0].reviewer).toMatch(/^\w+ \w\.$/);
    const t = await createTask(c);
    await propose(h, t.id);
    expect((await request(app).get(api(`/tasks/${t.id}/proposals`)).set(bearer(c))).body.data[0].helper).toMatchObject({ ratingAverage: 4.33, ratingCount: 3 });
    const list = await request(app).get(api(`/helpers/${h.id}/reviews?limit=2`)).set(bearer(c));
    expect(list.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, pages: 2 });
    expect(list.body.data[0]).toMatchObject({ rating: 4, comment: 'r4' });
    expect(list.body.data[0].reviewer).toMatch(/^\w+ \w\.$/); // abbreviated name only
    expect((await request(app).get(api(`/helpers/${c.id}/reviews`)).set(bearer(c))).status).toBe(404);
  });

  test('completedTasks increments only on confirmed', async () => {
    const f = await bookedFlow();
    await walkTo(f.h, f.booking.id, ['checked_in', 'in_progress', 'completed']);
    await review(f.c, f.booking.id, { rating: 5 });
    expect((await HelperProfile.findOne({ user: f.h.id })).completedTasks).toBe(0);
    await request(app).post(api(`/bookings/${f.booking.id}/confirm`)).set(bearer(f.c));
    expect((await HelperProfile.findOne({ user: f.h.id })).completedTasks).toBe(1);
    expect((await Booking.findById(f.booking.id)).status).toBe('confirmed');
  });
});

describe('private helper -> customer rating (FR-REV-03)', () => {
  const rate = (u, id, body) => request(app).post(api(`/bookings/${id}/rate-customer`)).set(bearer(u)).send(body);

  test('helper only, after completion, once; stored with direction; never public; does not touch helper rating', async () => {
    const f = await bookedFlow();
    expect((await rate(f.h, f.booking.id, { rating: 5 })).body.error.code).toBe('NOT_REVIEWABLE');
    await finish(f);
    expect((await rate(f.c, f.booking.id, { rating: 5 })).status).toBe(403);
    expect((await rate(await registerUser('helper'), f.booking.id, { rating: 5 })).status).toBe(404);
    expect((await rate(f.h, f.booking.id, { rating: 7 })).status).toBe(400);
    const ok = await rate(f.h, f.booking.id, { rating: 2, comment: 'Slow to respond' });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ rating: 2, private: true });
    expect((await rate(f.h, f.booking.id, { rating: 3 })).body.error.code).toBe('REVIEW_EXISTS');
    const doc = await Review.findOne({ booking: f.booking.id, direction: 'helper_to_customer' }).lean();
    expect(doc).toMatchObject({ rating: 2, comment: 'Slow to respond' });
    expect((await HelperProfile.findOne({ user: f.h.id })).ratingCount).toBe(0);
    // both directions can coexist for one booking (booking + direction uniqueness)
    expect((await request(app).post(api(`/bookings/${f.booking.id}/review`)).set(bearer(f.c)).send({ rating: 5 })).status).toBe(201);
    expect(await Review.countDocuments({ booking: f.booking.id })).toBe(2);
    const pub = await request(app).get(api(`/helpers/${f.h.id}/reviews`)).set(bearer(f.c));
    expect(pub.body.data).toHaveLength(1);
    expect(JSON.stringify(pub.body)).not.toContain('Slow to respond');
    expect(JSON.stringify((await request(app).get(api(`/bookings/${f.booking.id}`)).set(bearer(f.c))).body)).not.toContain('Slow to respond');
  });
});
