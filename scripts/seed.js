'use strict';
// Idempotent demo data (SPEC section 14). Usage: npm run seed   |   npm run seed -- --reset  (wipes the database first)
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
require('dns').setServers(['8.8.8.8', '1.1.1.1']);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PASSWORD = 'Demo@12345';
const H = 3600000;

const CREDENTIALS = [
  ['Admin', 'admin', '+9779800000000', 'Admin@12345', 'Dashboard, verification queue, complaints, settings'],
  ['Hari Shrestha', 'customer', '+9779811111111', PASSWORD, 'Customer with tasks, proposals and bookings at every stage'],
  ['Sunita Karki', 'customer', '+9779822222222', PASSWORD, 'Second customer (cancelled booking, resolved complaint)'],
  ['Maya Sharma', 'helper', '+9779833333333', PASSWORD, 'All 4 badges, rating 4.9, 32 tasks (Lalitpur; elder care, medicine, hospital)'],
  ['Sita Gurung', 'helper', '+9779844444444', PASSWORD, 'Identity + reference; police clearance REJECTED (child care locked)'],
  ['Anita Thapa', 'helper', '+9779855555555', PASSWORD, 'Identity + reference + healthcare qualification'],
  ['Ram Bahadur', 'helper', '+9779866666666', PASSWORD, 'No badges (everything locked), identity PENDING review'],
];

async function main() {
  require('dotenv').config({ quiet: true });
  if ((process.env.MONGODB_URI || '').includes('PASTE_YOUR')) {
    console.log('\n  Paste your MongoDB URI into backend/.env (MONGODB_URI=...) and run the seed again.\n');
    return;
  }
  const env = require('../src/config/environment');
  const { connect } = require('../src/config/database');
  await connect(env.MONGODB_URI);
  if (process.argv.includes('--reset')) { await mongoose.connection.dropDatabase(); console.log('Database dropped.'); }
  await Promise.all(Object.values(require('../src/models')).map((m) => m.init()));
  const result = await seed();
  console.log(result.skipped ? 'Demo data already present - nothing duplicated (use --reset for a fresh start).' : 'Demo data created.');
  printCredentials();
  await mongoose.disconnect();
}

function printCredentials() {
  const rows = [['Name', 'Role', 'Phone', 'Password'], ...CREDENTIALS.map((c) => c.slice(0, 4))];
  const w = [0, 1, 2, 3].map((i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r) => `| ${r.map((c, i) => c.padEnd(w[i])).join(' | ')} |`;
  console.log(`\n${line(rows[0])}\n|${w.map((n) => '-'.repeat(n + 2)).join('|')}|`);
  rows.slice(1).forEach((r) => console.log(line(r)));
  console.log('\nOTP codes appear in the server log (and in API responses as devOtp when OTP_DEV_MODE=true).\n');
}

async function seed() {
  const M = require('../src/models');
  const env = require('../src/config/environment');
  const { hash } = require('../src/services/authService');
  const paymentService = require('../src/services/paymentService');
  const { getSettings } = require('../src/services/settingsService');
  const { ensureUploadDirs } = require('../src/utils/files');
  const { normalizePhone } = require('../src/utils/phone');
  ensureUploadDirs();
  const settings = await getSettings();
  const now = Date.now();
  const ago = (h) => new Date(now - h * H);
  const ahead = (h) => new Date(now + h * H);

  /* ---- users (upsert by phone) ---- */
  const pw = await hash(PASSWORD);
  const upsertUser = async (fields) => {
    const phone = normalizePhone(fields.phone) || fields.phone;
    return M.User.findOneAndUpdate({ phone }, { $setOnInsert: { ...fields, phone, status: 'active' } }, { upsert: true, new: true });
  };
  if (!(await M.User.exists({ role: 'admin' }))) await upsertUser({ role: 'admin', name: 'Sahayogi Admin', phone: env.ADMIN_PHONE, passwordHash: await hash(env.ADMIN_PASSWORD) });
  const admin = await M.User.findOne({ role: 'admin' });
  const hari = await upsertUser({ role: 'customer', name: 'Hari Shrestha', phone: '+9779811111111', passwordHash: pw, area: 'Lalitpur', address: 'Pulchowk, Lalitpur' });
  const sunita = await upsertUser({ role: 'customer', name: 'Sunita Karki', phone: '+9779822222222', passwordHash: pw, area: 'Kathmandu', address: 'Baneshwor, Kathmandu' });
  const helperDefs = [
    ['maya', 'Maya Sharma', '+9779833333333', '1990-03-14', ['elder_checkin', 'elder_care_medical', 'medicine_collection', 'hospital_accompaniment'], ['Lalitpur', 'Kathmandu'], 'Caregiver with 8 years of elder-care experience.', { ratingAverage: 4.9, ratingCount: 32, completedTasks: 32, badges: { identity: true, reference: true, police_clearance: true, healthcare_qualification: true } }],
    ['sita', 'Sita Gurung', '+9779844444444', '1995-07-02', ['child_care', 'school_pickup', 'errands'], ['Lalitpur', 'Bhaktapur'], 'Nursery teacher and nanny.', { ratingAverage: 4.6, ratingCount: 11, completedTasks: 14, badges: { identity: true, reference: true } }],
    ['anita', 'Anita Thapa', '+9779855555555', '1988-11-23', ['elder_checkin', 'elder_care_medical', 'hospital_accompaniment', 'medicine_collection', 'transport'], ['Kathmandu', 'Lalitpur'], 'Registered nurse (staff nurse licence).', { ratingAverage: 4.7, ratingCount: 9, completedTasks: 12, badges: { identity: true, reference: true, healthcare_qualification: true } }],
    ['ram', 'Ram Bahadur', '+9779866666666', '2001-01-30', ['errands', 'grocery_delivery', 'document_delivery'], ['Lalitpur', 'Kathmandu'], 'Student, free in the afternoons.', { ratingAverage: 0, ratingCount: 0, completedTasks: 0, badges: {} }],
  ];
  const helpers = {};
  for (const [key, name, phone, dob, skills, areas, bio, stats] of helperDefs) {
    const u = await upsertUser({ role: 'helper', name, phone, passwordHash: pw, dateOfBirth: new Date(`${dob}T00:00:00Z`), area: areas[0] });
    await M.HelperProfile.findOneAndUpdate({ user: u._id }, { $setOnInsert: { user: u._id, skills, serviceAreas: areas, bio, ...stats } }, { upsert: true });
    helpers[key] = u;
  }
  const { maya, sita, anita, ram } = helpers;

  if (await M.Task.exists({ customer: hari._id })) return { skipped: true };

  /* ---- verification items (+ placeholder images generated now) ---- */
  const placeholder = (user, n) => {
    const dir = path.join(env.uploadRoot, 'verification', String(user._id));
    fs.mkdirSync(dir, { recursive: true });
    const file = `seed-${n}.png`;
    fs.writeFileSync(path.join(dir, file), PNG);
    return `verification/${user._id}/${file}`;
  };
  const files = (user, labels) => labels.map((label, i) => ({ path: placeholder(user, `${label}-${i}`), mime: 'image/png', label, size: PNG.length }));
  const approved = (user, type, f) => ({ user: user._id, type, files: f || [], status: 'approved', reviewer: admin._id, reviewedAt: ago(200) });
  await M.VerificationItem.insertMany([
    approved(maya, 'identity', files(maya, ['citizenship_front', 'selfie'])), approved(maya, 'reference'), approved(maya, 'police_clearance', files(maya, ['document'])), approved(maya, 'healthcare_qualification', files(maya, ['document'])),
    approved(sita, 'identity', files(sita, ['citizenship_front', 'selfie'])), approved(sita, 'reference'),
    approved(anita, 'identity', files(anita, ['citizenship_front', 'selfie'])), approved(anita, 'reference'), approved(anita, 'healthcare_qualification', files(anita, ['document'])),
    { user: ram._id, type: 'identity', files: files(ram, ['citizenship_front', 'selfie']), status: 'pending' },
    { user: sita._id, type: 'police_clearance', files: files(sita, ['document']), status: 'rejected', reviewer: admin._id, reviewedAt: ago(30), reason: 'The document photo is blurry. Please upload a clear scan.' },
  ]);

  /* ---- open tasks and proposals in different statuses ---- */
  const task = (customer, category, title, description, budget, area, scheduledAt, extra = {}) => ({
    customer: customer._id, category, title, description, budget, area, address: customer.address, scheduledAt, expiresAt: ahead(24 * settings.taskExpiryDays), status: 'open', ...extra,
  });
  const [elder, , medicine, hospital] = await M.Task.insertMany([
    task(hari, 'elder_checkin', 'Elder care visit', 'Visit my father, check his blood pressure reading and keep him company for two hours.', 600, 'Lalitpur', ahead(48)),
    task(hari, 'school_pickup', 'School pickup for two kids', 'Pick up two children from Lalitpur school at 3:30 pm on weekdays.', 800, 'Lalitpur', ahead(72), { scheduleType: 'recurring', recurrence: { frequency: 'weekly', endDate: ahead(24 * 28) } }),
    task(sunita, 'medicine_collection', 'Medicine collection from pharmacy', 'Collect a prescription from Teaching Hospital pharmacy and deliver it to Baneshwor.', 300, 'Kathmandu', ahead(30)),
    task(sunita, 'hospital_accompaniment', 'Hospital accompaniment', 'Accompany my mother to a cardiology appointment and wait with her.', 1200, 'Kathmandu', ahead(96)),
    task(hari, 'grocery_delivery', 'Weekly grocery delivery', 'Buy vegetables and staples from the market and bring them home.', 400, 'Lalitpur', ahead(60)),
    task(sunita, 'child_care', 'Evening child care', 'Look after a 5-year-old from 5 pm to 9 pm.', 1500, 'Lalitpur', ahead(120)),
  ]);
  const proposals = await M.Proposal.insertMany([
    { task: elder._id, helper: maya._id, price: 550, message: 'I visit elders regularly and can bring a BP monitor.', status: 'sent' },
    { task: elder._id, helper: anita._id, price: 580, message: 'Registered nurse, happy to help.', availabilityNote: 'Free after 2 pm', status: 'shortlisted' },
    { task: medicine._id, helper: maya._id, price: 280, message: 'I pass that pharmacy daily.', status: 'withdrawn' },
    { task: medicine._id, helper: anita._id, price: 300, message: 'Can collect it this evening.', status: 'sent' },
    { task: hospital._id, helper: anita._id, price: 1100, message: 'I work at a cardiology clinic and know the process.', status: 'sent' },
    { task: hospital._id, helper: maya._id, price: 1250, message: 'Available all day.', status: 'declined' },
  ]);
  await M.Task.updateOne({ _id: elder._id }, { proposalCount: 2 });
  await M.Task.updateOne({ _id: medicine._id }, { proposalCount: 1 });
  await M.Task.updateOne({ _id: hospital._id }, { proposalCount: 1 });

  /* ---- one booking at every lifecycle stage, each with a payment record ---- */
  const BOOKING_TASK_STATUS = { accepted: 'booked', on_the_way: 'booked', checked_in: 'in_progress', in_progress: 'in_progress', completed: 'in_progress', disputed: 'in_progress', confirmed: 'completed', cancelled: 'cancelled' };
  const makeBooking = async ({ customer, helper, category, title, price, status, history, pay = {}, scheduledAgo = 1, area = 'Lalitpur', extra = {} }) => {
    const t = await M.Task.create({ ...task(customer, category, title, `${title} (demo booking)`, price, area, ago(scheduledAgo)), status: BOOKING_TASK_STATUS[status], expiresAt: ahead(24) });
    const p = await M.Proposal.create({ task: t._id, helper: helper._id, price, message: 'Demo accepted proposal', status: 'accepted' });
    await M.Task.updateOne({ _id: t._id }, { acceptedProposal: p._id, proposalCount: 0 });
    const statusHistory = history.map(([s, hoursAgo, by]) => ({ status: s, at: ago(hoursAgo), by }));
    const b = await M.Booking.create({ task: t._id, customer: customer._id, helper: helper._id, proposal: p._id, agreedPrice: price, status, statusHistory, ...extra });
    const payment = await paymentService.createForBooking(b, settings.commissionRate);
    await M.Payment.updateOne({ _id: payment._id }, pay);
    return { t, p, b };
  };
  const path1 = (...steps) => [['accepted', 100, 'customer'], ...steps];
  const accepted = await makeBooking({ customer: hari, helper: maya, category: 'medicine_collection', title: 'Medicine from Patan pharmacy', price: 350, status: 'accepted', history: [['accepted', 2, 'customer']], scheduledAgo: -24 });
  const onTheWay = await makeBooking({ customer: sunita, helper: sita, category: 'errands', title: 'Collect parcel from courier office', price: 500, status: 'on_the_way', history: [['accepted', 5, 'customer'], ['on_the_way', 0.5, 'helper']], scheduledAgo: -1, area: 'Kathmandu' });
  await makeBooking({ customer: hari, helper: maya, category: 'elder_checkin', title: 'Sunday check-in for Baje', price: 600, status: 'checked_in', history: [['accepted', 24, 'customer'], ['checked_in', 0.4, 'helper']], scheduledAgo: 0.5, extra: { checkInAt: ago(0.4) }, pay: {} });
  await makeBooking({ customer: sunita, helper: anita, category: 'hospital_accompaniment', title: 'Dialysis visit accompaniment', price: 1200, status: 'in_progress', history: [['accepted', 30, 'customer'], ['on_the_way', 3, 'helper'], ['checked_in', 2.5, 'helper'], ['in_progress', 2, 'helper']], scheduledAgo: 2.5, area: 'Kathmandu', extra: { checkInAt: ago(2.5) } });
  const completed = await makeBooking({ customer: hari, helper: sita, category: 'errands', title: 'Bank deposit and bill payment', price: 450, status: 'completed', history: [...path1(['checked_in', 6, 'helper'], ['in_progress', 5.5, 'helper'], ['completed', 3, 'helper'])], scheduledAgo: 6, extra: { checkInAt: ago(6), completedAt: ago(3), autoConfirmDeadline: ahead(45), notes: [{ by: sita._id, text: 'Deposit slip and receipts handed to the customer.', at: ago(3) }] }, pay: { method: 'mobile_wallet', walletProvider: 'esewa' } });
  const confirmedDefs = [
    { customer: hari, helper: maya, price: 600, title: 'Elder care visit (last Saturday)', days: 5, rating: 5, comment: 'Maya was wonderful with my father. Very caring and punctual.', priv: [5, 'Polite and clear instructions.'] },
    { customer: sunita, helper: maya, price: 800, title: 'Hospital follow-up accompaniment', days: 3, rating: 5, comment: 'Calm and professional.', area: 'Kathmandu', category: 'hospital_accompaniment' },
    { customer: hari, helper: maya, price: 350, title: 'Medicine pickup', days: 1, rating: 4, comment: 'On time, picked up everything correctly.', category: 'medicine_collection' },
  ];
  const confirmed = [];
  for (const d of confirmedDefs) {
    const paidAt = ago(24 * d.days - 2);
    const r = await makeBooking({
      customer: d.customer, helper: d.helper, category: d.category || 'elder_checkin', title: d.title, price: d.price, status: 'confirmed', area: d.area || 'Lalitpur', scheduledAgo: 24 * d.days + 4,
      history: [['accepted', 24 * d.days + 30, 'customer'], ['checked_in', 24 * d.days + 4, 'helper'], ['in_progress', 24 * d.days + 3.5, 'helper'], ['completed', 24 * d.days + 2, 'helper'], ['confirmed', 24 * d.days, 'customer']],
      extra: { checkInAt: ago(24 * d.days + 4), completedAt: ago(24 * d.days + 2), confirmedAt: ago(24 * d.days) }, pay: { status: 'paid', paidAt, method: d.days === 3 ? 'mobile_wallet' : 'cash', walletProvider: d.days === 3 ? 'khalti' : undefined },
    });
    await M.Review.create({ booking: r.b._id, customer: d.customer._id, helper: d.helper._id, direction: 'customer_to_helper', rating: d.rating, comment: d.comment });
    if (d.priv) await M.Review.create({ booking: r.b._id, customer: d.customer._id, helper: d.helper._id, direction: 'helper_to_customer', rating: d.priv[0], comment: d.priv[1] });
    confirmed.push(r);
  }
  await makeBooking({ customer: sunita, helper: sita, category: 'errands', title: 'Pick up laundry', price: 300, status: 'cancelled', history: [['accepted', 20, 'customer'], ['cancelled', 18, 'customer']], scheduledAgo: -10, area: 'Kathmandu', extra: { cancellation: { by: sunita._id, reason: 'Plans changed, no longer needed', at: ago(18) } }, pay: { status: 'void' } });
  await M.User.updateOne({ _id: sunita._id }, { cancellationCount: 1 });
  const disputed = await makeBooking({ customer: hari, helper: anita, category: 'medicine_collection', title: 'Prescription refill pickup', price: 320, status: 'disputed', history: [...path1(['checked_in', 30, 'helper'], ['in_progress', 29, 'helper'], ['completed', 26, 'helper'], ['disputed', 20, 'customer'])], scheduledAgo: 30, extra: { checkInAt: ago(30), completedAt: ago(26), autoConfirmDeadline: ahead(22) } });

  /* ---- complaints ---- */
  const [complaint1] = await M.Complaint.insertMany([
    { reporter: hari._id, subjectUser: anita._id, booking: disputed.b._id, reason: 'Wrong medicine delivered', details: 'The prescription brought was not the one I asked for.', status: 'open', source: 'problem_after_completion' },
    { reporter: sunita._id, subjectUser: sita._id, reason: 'Arrived 40 minutes late', details: 'The helper arrived late for an earlier errand and did not call.', status: 'resolved', source: 'user_report', resolution: 'Helper was reminded to message when delayed.', resolvedBy: admin._id, resolvedAt: ago(10) },
  ]);

  /* ---- notifications ---- */
  const note = (user, type, title, body, data = {}, read = false) => ({ user: user._id, type, title, body, data, ...(read ? { readAt: ago(1) } : {}) });
  await M.Notification.insertMany([
    note(hari, 'proposal_received', 'New proposal', 'Maya Sharma offered NPR 550 for "Elder care visit"', { taskId: String(elder._id), proposalId: String(proposals[0]._id) }),
    note(hari, 'proposal_received', 'New proposal', 'Anita Thapa offered NPR 580 for "Elder care visit"', { taskId: String(elder._id), proposalId: String(proposals[1]._id) }),
    note(hari, 'completion_requested', 'Task completed - please confirm', 'Confirm completion or report a problem within 48 hours.', { bookingId: String(completed.b._id) }),
    note(hari, 'payment_received', 'Payment recorded', 'Maya Sharma confirmed receiving NPR 350.', { bookingId: String(confirmed[2].b._id) }, true),
    note(sunita, 'proposal_received', 'New proposal', 'Anita Thapa offered NPR 1100 for "Hospital accompaniment"', { taskId: String(hospital._id) }),
    note(sunita, 'complaint_update', 'Complaint update', 'Your complaint was resolved: Helper was reminded to message when delayed.', {}, true),
    note(maya, 'task_matched', 'New task near you', 'Elder care visit in Lalitpur - NPR 600', { taskId: String(elder._id) }),
    note(maya, 'proposal_accepted', 'Proposal accepted', 'Your proposal for "Medicine from Patan pharmacy" was accepted.', { bookingId: String(accepted.b._id) }, true),
    note(maya, 'verification_approved', 'Verification approved', 'Your healthcare qualification item was approved.', {}, true),
    note(sita, 'verification_rejected', 'Verification rejected', 'Your police clearance item was rejected: The document photo is blurry. Please upload a clear scan.'),
    note(sita, 'booking_status', 'Booking update', 'Sunita Karki is waiting for you at the courier office.', { bookingId: String(onTheWay.b._id) }),
    note(anita, 'proposal_declined', 'Proposal not selected', 'Another helper was chosen for a task.', {}, true),
    note(admin, 'complaint_update', 'New complaint', 'Wrong medicine delivered', { complaintId: String(complaint1._id) }),
  ]);

  /* ---- a short chat on the Elder care visit ---- */
  const thread = require('../src/services/messageService').threadKey(elder._id, hari._id, maya._id);
  const msg = (from, to, text, hoursAgo, read) => ({ task: elder._id, thread, sender: from._id, receiver: to._id, text, createdAt: ago(hoursAgo), updatedAt: ago(hoursAgo), ...(read ? { readAt: ago(hoursAgo - 0.1) } : {}) });
  await M.Message.insertMany([
    msg(hari, maya, 'Hello Maya, can you visit my father on Saturday morning?', 5, true),
    msg(maya, hari, 'Namaste Hari ji, yes I can. I will bring a blood pressure monitor too.', 4.5, true),
    msg(hari, maya, 'Great. Please call before you arrive.', 4, true),
    msg(maya, hari, 'Of course, I will message you when I leave home.', 3.5, false),
  ]);
  await M.Notification.create(note(hari, 'message', 'Maya Sharma', 'Of course, I will message you when I leave home.', { taskId: String(elder._id), from: String(maya._id) }));
  return { skipped: false };
}

module.exports = { seed, CREDENTIALS, printCredentials };

if (require.main === module) main().catch((err) => { console.error(err); process.exit(1); });
