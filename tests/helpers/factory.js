const request = require('supertest');
const bcrypt = require('bcryptjs');
const { createApp } = require('../../src/app');
const { User, HelperProfile } = require('../../src/models');
const { CATEGORY_KEYS } = require('../../src/config/constants');

const app = createApp();
let counter = 0;
const nextPhone = () => { counter += 1; return `98${String(30000000 + counter)}`; };
const bearer = (u) => ({ Authorization: `Bearer ${typeof u === 'string' ? u : u.token}` });
const dob = (yearsAgo) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - yearsAgo); d.setUTCDate(d.getUTCDate() - 2); return d.toISOString().slice(0, 10); };

/** register -> verify OTP (dev mode) through the real API. Returns { id, phone, token, refresh, user }. */
async function registerUser(role = 'customer', overrides = {}) {
  const phone = overrides.phone || nextPhone();
  const body = {
    role, name: overrides.name || `${role} ${phone.slice(-4)}`, phone, password: 'Passw0rd1',
    ...(role === 'helper' ? { dateOfBirth: dob(30), serviceAreas: ['Lalitpur', 'Kathmandu'], skills: CATEGORY_KEYS } : {}),
    ...overrides,
  };
  const reg = await request(app).post('/api/v1/auth/register').send(body);
  if (reg.status !== 201) throw new Error(`register failed: ${JSON.stringify(reg.body)}`);
  const ver = await request(app).post('/api/v1/auth/verify-otp').send({ phone, code: reg.body.data.devOtp });
  if (ver.status !== 200) throw new Error(`verify failed: ${JSON.stringify(ver.body)}`);
  const d = ver.body.data;
  return { id: d.user.id, phone: d.user.phone, token: d.accessToken, refresh: d.refreshToken, user: d.user, password: 'Passw0rd1' };
}

async function makeAdmin() {
  const phone = `+977${nextPhone()}`;
  const admin = await User.create({ role: 'admin', name: 'Admin', phone, passwordHash: await bcrypt.hash('Admin@12345', 4), status: 'active' });
  const res = await request(app).post('/api/v1/auth/login').send({ phone, password: 'Admin@12345' });
  return { id: String(admin._id), phone, token: res.body.data.accessToken };
}

/** Marks badges on a helper profile directly (tests of the real derivation live in verification.test.js). */
async function giveBadges(helper, badges) {
  const set = Object.fromEntries(badges.map((b) => [`badges.${b}`, true]));
  await HelperProfile.updateOne({ user: helper.id }, { $set: set });
}

async function clearDb() {
  const mongoose = require('mongoose');
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
}

const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString();

async function createTask(customer, overrides = {}) {
  const res = await request(app).post('/api/v1/tasks').set(bearer(customer)).send({
    category: 'errands', description: 'Collect a parcel and bring it home', scheduledAt: inDays(2), area: 'Lalitpur',
    address: 'Pulchowk, house 12', budget: 600, ...overrides,
  });
  if (res.status !== 201) throw new Error(`createTask failed: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

const propose = (helper, taskId, body = {}) => request(app).post(`/api/v1/tasks/${taskId}/proposals`).set(bearer(helper)).send({ price: 550, message: 'I can help', ...body });

/** Helper with identity badge (enough for errands and the other identity-only categories). */
async function makeHelper(overrides = {}, badges = ['identity']) {
  const h = await registerUser('helper', overrides);
  await giveBadges(h, badges);
  return h;
}

async function setSettings(patch) {
  const { getSettings } = require('../../src/services/settingsService');
  const { Setting } = require('../../src/models');
  await getSettings();
  await Setting.updateOne({ key: 'global' }, { $set: patch });
}

/** customer + helper + task + accepted proposal -> { c, h, task, booking } */
async function bookedFlow(taskOverrides = {}, price = 600) {
  const c = await registerUser('customer');
  const h = await makeHelper();
  const task = await createTask(c, taskOverrides);
  const p = (await propose(h, task.id, { price })).body.data;
  const r = await request(app).post(`/api/v1/proposals/${p.id}/accept`).set(bearer(c));
  if (r.status !== 200) throw new Error(`accept failed: ${JSON.stringify(r.body)}`);
  return { c, h, task, booking: r.body.data.booking };
}

const setStatus = (h, id, status, extra = {}) => request(app).post(`/api/v1/bookings/${id}/status`).set(bearer(h)).send({ status, ...extra });
async function walkTo(h, id, steps) { for (const s of steps) { const r = await setStatus(h, id, s); if (r.status !== 200) throw new Error(`walk ${s}: ${JSON.stringify(r.body)}`); } }

module.exports = { bookedFlow, setStatus, walkTo, app, request, registerUser, makeAdmin, giveBadges, bearer, nextPhone, dob, clearDb, inDays, createTask, propose, makeHelper, setSettings };
