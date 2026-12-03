'use strict';
const { DISCLAIMER } = require('../config/constants');

const idOf = (x) => (x === null || x === undefined ? x : String(x._id || x));
const isObjectId = (v) => v && v._bsontype === 'ObjectId';
const populated = (v) => !!v && !isObjectId(v) && !!v._id; // a bare ObjectId also exposes ._id
const HIDDEN = new Set(['__v', 'passwordHash', 'refreshTokenHashes', 'codeHash', 'pushToken']);

/** Generic: _id -> id, ObjectId -> string, drops internals. Specific serializers below handle privacy. */
function clean(v) {
  if (v === null || v === undefined) return v;
  if (Array.isArray(v)) return v.map(clean);
  if (v instanceof Date) return v;
  if (isObjectId(v)) return String(v);
  if (typeof v === 'object') {
    const src = typeof v.toObject === 'function' ? v.toObject() : v;
    const out = {};
    Object.entries(src).forEach(([k, val]) => {
      if (!HIDDEN.has(k)) out[k === '_id' ? 'id' : k] = clean(val);
    });
    return out;
  }
  return v;
}

const avatarUrl = (u) => (u.avatarPath ? `/api/v1/users/${idOf(u)}/avatar` : null);
const selfCtx = (id) => ({ viewerId: String(id), isAdmin: false, canSeeContact: () => false, canSeeTaskAddress: () => false });

/** NFR-PRI-02: phone/address of a user appear only for self, admin, or a counterpart with a booking. */
function user(u, ctx) {
  if (!u) return null;
  const id = idOf(u);
  const self = !!ctx && ctx.viewerId === id;
  const admin = !!ctx && ctx.isAdmin;
  const out = { id, role: u.role, name: u.name, avatarUrl: avatarUrl(u), area: u.area || null, createdAt: u.createdAt };
  if (self || admin || (ctx && ctx.canSeeContact(id))) {
    out.phone = u.phone;
    out.address = u.address || null;
  }
  if (self || admin) {
    Object.assign(out, { email: u.email || null, dateOfBirth: u.dateOfBirth || null, status: u.status });
  }
  if (admin) Object.assign(out, { cancellationCount: u.cancellationCount, suspendedReason: u.suspendedReason || null, lastLoginAt: u.lastLoginAt || null });
  return out;
}

const verifiedCount = (badges = {}) => Object.values({ i: badges.identity, r: badges.reference, p: badges.police_clearance, h: badges.healthcare_qualification }).filter(Boolean).length;

/** NFR-TRU-01: four separate badges + a count; never a "fully verified" flag. */
function helperProfile(p) {
  if (!p) return null;
  const b = p.badges || {};
  return {
    id: idOf(p),
    skills: p.skills || [],
    serviceAreas: p.serviceAreas || [],
    bio: p.bio || '',
    availability: { isAvailable: p.availability ? p.availability.isAvailable : true, slots: p.availability ? clean(p.availability.slots) : [] },
    ratingAverage: p.ratingAverage || 0,
    ratingCount: p.ratingCount || 0,
    completedTasks: p.completedTasks || 0,
    badges: { identity: !!b.identity, reference: !!b.reference, police_clearance: !!b.police_clearance, healthcare_qualification: !!b.healthcare_qualification },
    verifiedCount: verifiedCount(b),
  };
}

/** Compact helper card used in proposals / conversations. */
function helperSummary(u, p, ctx) {
  const base = user(u, ctx);
  const prof = helperProfile(p) || {};
  return {
    ...base,
    skills: prof.skills,
    serviceAreas: prof.serviceAreas,
    ratingAverage: prof.ratingAverage,
    ratingCount: prof.ratingCount,
    completedTasks: prof.completedTasks,
    badges: prof.badges,
    verifiedCount: prof.verifiedCount,
  };
}

module.exports = { idOf, clean, user, helperProfile, helperSummary, selfCtx, avatarUrl, verifiedCount, DISCLAIMER };

const shortName = (name = '') => {
  const [first, ...rest] = String(name).trim().split(/\s+/);
  return rest.length ? `${first} ${rest[rest.length - 1][0]}.` : first;
};

function verification(item, { withUser = false } = {}) {
  const id = idOf(item);
  return {
    id,
    type: item.type,
    status: item.status,
    reason: item.reason || null,
    documentNumber: item.documentNumber || null,
    referenceContact: item.referenceContact ? clean(item.referenceContact) : null,
    files: (item.files || []).map((f, i) => ({ index: i, label: f.label, mime: f.mime, size: f.size, url: `/api/v1/verification/files/${id}/${i}` })),
    reviewedAt: item.reviewedAt || null,
    reviewer: item.reviewer ? idOf(item.reviewer) : null,
    createdAt: item.createdAt,
    ...(withUser && item.user ? { user: populated(item.user) ? { id: idOf(item.user), name: item.user.name, role: item.user.role, phone: item.user.phone } : { id: idOf(item.user) } } : { user: idOf(item.user) }),
  };
}

module.exports.shortName = shortName;
module.exports.verification = verification;

const { CATEGORIES } = require('../config/constants');

function taskSummary(t, ctx) {
  const out = { id: idOf(t), title: t.title, category: t.category, area: t.area, scheduledAt: t.scheduledAt, budget: t.budget, status: t.status };
  if (ctx.canSeeTaskAddress(t)) out.address = t.address || null; // NFR-PRI-02
  return out;
}

/** The ONE task serializer: address is included only for the owner, an admin, or a party to a booking. */
function task(t, ctx, extra = {}) {
  const customerId = idOf(t.customer);
  const owner = ctx.viewerId === customerId;
  const out = {
    id: idOf(t),
    customer: populated(t.customer) ? user(t.customer, ctx) : customerId,
    category: t.category,
    title: t.title,
    description: t.description,
    scheduledAt: t.scheduledAt,
    scheduleType: t.scheduleType,
    recurrence: t.recurrence && t.recurrence.frequency ? { frequency: t.recurrence.frequency, endDate: t.recurrence.endDate } : null,
    area: t.area,
    budget: t.budget,
    status: t.status,
    proposalCount: t.proposalCount,
    expiresAt: t.expiresAt,
    requiredBadges: CATEGORIES[t.category].requiredBadges,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
  if (ctx.canSeeTaskAddress(t)) out.address = t.address || null;
  if (owner || ctx.isAdmin) {
    out.acceptedProposal = t.acceptedProposal ? idOf(t.acceptedProposal) : null;
    out.invitedHelpers = (t.invitedHelpers || []).map(idOf);
  }
  return { ...out, ...extra };
}

function proposal(p, ctx, { helper, profile, taskDoc } = {}) {
  return {
    id: idOf(p),
    task: taskDoc ? taskSummary(taskDoc, ctx) : idOf(p.task),
    helper: helper ? helperSummary(helper, profile, ctx) : idOf(p.helper),
    price: p.price,
    message: p.message,
    confirmedTime: p.confirmedTime,
    availabilityNote: p.availabilityNote || '',
    status: p.status,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

const payment = (p) => (p ? {
  id: idOf(p), booking: idOf(p.booking), agreedPrice: p.agreedPrice, commissionRate: p.commissionRate,
  commissionAmount: p.commissionAmount, helperPayout: p.helperPayout, method: p.method, walletProvider: p.walletProvider || null,
  status: p.status, paidAt: p.paidAt || null, receiptNumber: p.receiptNumber, createdAt: p.createdAt,
} : null);

function booking(b, ctx, { taskDoc, customer, helper, profile, paymentDoc } = {}) {
  const id = idOf(b);
  return {
    id,
    task: taskDoc ? taskSummary(taskDoc, ctx) : idOf(b.task),
    customer: customer ? user(customer, ctx) : idOf(b.customer),
    helper: helper ? helperSummary(helper, profile, ctx) : idOf(b.helper),
    proposal: idOf(b.proposal),
    agreedPrice: b.agreedPrice,
    status: b.status,
    statusHistory: clean(b.statusHistory || []),
    checkInAt: b.checkInAt || null,
    completedAt: b.completedAt || null,
    confirmedAt: b.confirmedAt || null,
    autoConfirmDeadline: b.autoConfirmDeadline || null,
    notes: (b.notes || []).map((n) => ({ by: idOf(n.by), text: n.text, at: n.at })),
    proofPhotos: (b.proofPhotos || []).map((p, i) => ({ index: i, at: p.at, url: `/api/v1/bookings/${id}/proof/${i}` })),
    cancellation: b.cancellation && b.cancellation.at ? { by: idOf(b.cancellation.by), reason: b.cancellation.reason, at: b.cancellation.at } : null,
    occurrences: clean(b.occurrences || []),
    payment: paymentDoc ? payment(paymentDoc) : undefined,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  };
}

Object.assign(module.exports, { task, taskSummary, proposal, booking, payment });

const review = (r, { reviewerName } = {}) => ({
  id: idOf(r), booking: idOf(r.booking), rating: r.rating, comment: r.comment || '', createdAt: r.createdAt,
  ...(reviewerName !== undefined ? { reviewer: reviewerName } : {}),
});
module.exports.review = review;

const message = (m) => ({
  id: idOf(m), task: idOf(m.task), booking: m.booking ? idOf(m.booking) : null, sender: idOf(m.sender), receiver: idOf(m.receiver),
  text: m.text, readAt: m.readAt || null, createdAt: m.createdAt,
});

const complaint = (c) => ({
  id: idOf(c), reporter: populated(c.reporter) ? { id: idOf(c.reporter), name: c.reporter.name, role: c.reporter.role } : idOf(c.reporter),
  subjectUser: c.subjectUser ? (populated(c.subjectUser) ? { id: idOf(c.subjectUser), name: c.subjectUser.name, role: c.subjectUser.role } : idOf(c.subjectUser)) : null,
  booking: c.booking ? idOf(c.booking) : null, reason: c.reason, details: c.details || '', status: c.status, source: c.source,
  resolution: c.resolution || null, resolvedBy: c.resolvedBy ? idOf(c.resolvedBy) : null, resolvedAt: c.resolvedAt || null, createdAt: c.createdAt, updatedAt: c.updatedAt,
});

Object.assign(module.exports, { message, complaint });

const notification = (n) => ({ id: idOf(n), type: n.type, title: n.title, body: n.body || '', data: clean(n.data || {}), readAt: n.readAt || null, createdAt: n.createdAt });
module.exports.notification = notification;
