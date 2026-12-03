const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../src/app');
const models = require('../src/models');
const C = require('../src/config/constants');
const { normalizePhone } = require('../src/utils/phone');
const { splitPayment } = require('../src/utils/money');
const { loadEnv } = require('../src/config/loadEnv');
const { ageFrom } = require('../src/utils/dates');

const app = createApp();

describe('foundation', () => {
  test('GET /health returns the success shape', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.db).toBe('connected');
  });

  test('unknown route returns the error shape', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, error: { code: 'ROUTE_NOT_FOUND', message: expect.any(String), details: [] } });
  });

  test('malformed JSON returns INVALID_JSON', async () => {
    const res = await request(app).post('/api/v1/nope').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  test('exactly 14 models exist', () => {
    expect(Object.keys(models).sort()).toEqual(['Block', 'Booking', 'Complaint', 'HelperProfile', 'Message', 'Notification', 'Otp', 'Payment', 'Proposal', 'Review', 'Setting', 'Task', 'User', 'VerificationItem'].sort());
    expect(mongoose.modelNames()).toHaveLength(14);
  });

  test('Review uniqueness is booking + direction', async () => {
    const idx = await models.Review.collection.indexes();
    expect(idx.some((i) => i.unique && i.key.booking === 1 && i.key.direction === 1)).toBe(true);
  });
});

describe('constants', () => {
  test('exactly the 10 category keys', () => {
    expect(C.CATEGORY_KEYS.sort()).toEqual(['child_care', 'document_delivery', 'elder_care_medical', 'elder_checkin', 'errands', 'grocery_delivery', 'hospital_accompaniment', 'medicine_collection', 'school_pickup', 'transport'].sort());
  });

  test.each([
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
  ])('badge map for %s', (cat, badges) => {
    expect(C.BADGE_REQUIREMENTS[cat]).toEqual(badges);
  });
});

describe('utils', () => {
  test.each([
    ['9841234567', '+9779841234567'], ['+9779741234567', '+9779741234567'], ['9779641234567', '+9779641234567'],
    ['98-4123 4567', '+9779841234567'], ['9541234567', null], ['984123456', null], ['abc', null], [undefined, null],
  ])('normalizePhone(%s)', (input, out) => expect(normalizePhone(input)).toBe(out));

  test('commission: 600 at 10% = 60/540, at 15% = 90/510', () => {
    expect(splitPayment(600, 0.1)).toEqual({ commissionAmount: 60, helperPayout: 540 });
    expect(splitPayment(600, 0.15)).toEqual({ commissionAmount: 90, helperPayout: 510 });
  });

  test('commission rounds to integers and always sums to price', () => {
    const { commissionAmount, helperPayout } = splitPayment(555, 0.13);
    expect(Number.isInteger(commissionAmount)).toBe(true);
    expect(commissionAmount + helperPayout).toBe(555);
  });

  test('ageFrom', () => {
    expect(ageFrom('2000-06-15', new Date('2026-06-14T00:00:00Z'))).toBe(25);
    expect(ageFrom('2000-06-15', new Date('2026-06-15T00:00:00Z'))).toBe(26);
  });

  test('env validation rejects missing secrets and out-of-range commission', () => {
    expect(() => loadEnv({ MONGODB_URI: 'x' })).toThrow(/JWT_ACCESS_SECRET/);
    const base = { MONGODB_URI: 'x', JWT_ACCESS_SECRET: 'a'.repeat(20), JWT_REFRESH_SECRET: 'b'.repeat(20) };
    expect(() => loadEnv({ ...base, DEFAULT_COMMISSION_RATE: '0.2' })).toThrow(/DEFAULT_COMMISSION_RATE/);
    expect(loadEnv(base).DEFAULT_COMMISSION_RATE).toBe(0.1);
  });
});
