'use strict';
const { VerificationItem, HelperProfile } = require('../models');
const { BADGES } = require('../config/constants');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const { removeFiles, resolveStored, toRelative, streamStored } = require('../utils/files');
const notifications = require('./notificationService');

/** NFR-TRU-01: a badge exists only while an approved item of that type exists. Never set from client input. */
async function recomputeBadges(userId) {
  const approved = await VerificationItem.find({ user: userId, status: 'approved' }).select('type').lean();
  const types = new Set(approved.map((i) => i.type));
  const badges = Object.fromEntries(BADGES.map((b) => [`badges.${b}`, types.has(b)]));
  await HelperProfile.updateOne({ user: userId }, { $set: badges });
}

function assertShape(type, labels, files, referenceContact) {
  const bad = (m) => ApiError.badRequest('INVALID_VERIFICATION', m);
  if (files.length !== labels.length) throw bad('Provide exactly one label per uploaded file');
  if (type === 'identity') {
    if (!labels.includes('selfie') || !(labels.includes('citizenship_front') || labels.includes('document'))) {
      throw bad('Identity needs an identity document (citizenship_front or document) and a selfie holding it');
    }
  } else if (type === 'reference') {
    if (!referenceContact) throw bad('A reference needs name, phone and relation');
  } else if (!files.length) {
    throw bad('Attach the document file');
  }
}

/** FR-VER-01/02. Customers may submit identity only; helpers all four types. */
async function submit(user, body, files) {
  const { type, labels, documentNumber, referenceName, referencePhone, referenceRelation } = body;
  if (user.role === 'admin') throw ApiError.forbidden('FORBIDDEN', 'Administrators cannot submit verification items');
  if (user.role === 'customer' && type !== 'identity') throw ApiError.forbidden('FORBIDDEN', 'Customers can only submit identity verification');
  const referenceContact = referenceName && referencePhone && referenceRelation
    ? { name: referenceName, phone: referencePhone, relation: referenceRelation } : undefined;
  assertShape(type, labels, files, referenceContact);
  if (await VerificationItem.exists({ user: user.id, type, status: { $in: ['pending', 'approved'] } })) {
    throw ApiError.conflict('VERIFICATION_EXISTS', `You already have a pending or approved ${type.replace('_', ' ')} item`);
  }
  try {
    const item = await VerificationItem.create({
      user: user.id, type, documentNumber, referenceContact,
      files: files.map((f, i) => ({ path: toRelative(f.path), mime: f.mimetype, label: labels[i], size: f.size })),
    });
    return serializers.verification(item);
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('VERIFICATION_EXISTS', 'You already have a pending or approved item of this type');
    throw err;
  }
}

async function listMine(userId, { skip, limit }) {
  const [rows, total] = await Promise.all([
    VerificationItem.find({ user: userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    VerificationItem.countDocuments({ user: userId }),
  ]);
  return { rows: rows.map((r) => serializers.verification(r)), total };
}

async function removeMine(userId, id) {
  const item = await VerificationItem.findOne({ _id: id, user: userId });
  if (!item) throw ApiError.notFound('NOT_FOUND', 'Verification item not found');
  if (item.status === 'approved') throw ApiError.conflict('INVALID_STATE', 'Approved items cannot be deleted');
  removeFiles(item.files.map((f) => resolveStored(f.path)).filter(Boolean));
  await item.deleteOne();
  return { deleted: true };
}

/** NFR-PRI-01: only the owner or an admin may read a document, and only through this authenticated stream. */
async function streamFile(viewer, itemId, index, res) {
  const item = await VerificationItem.findById(itemId).lean();
  if (!item) throw ApiError.notFound('NOT_FOUND', 'File not found');
  if (viewer.role !== 'admin' && String(item.user) !== viewer.id) throw ApiError.forbidden('FORBIDDEN', 'You cannot access this file');
  const file = item.files[index];
  if (!file || !streamStored(res, file.path)) throw ApiError.notFound('NOT_FOUND', 'File not found');
}

async function adminList({ status, type, skip, limit }) {
  const filter = { ...(status ? { status } : {}), ...(type ? { type } : {}) };
  const [rows, total] = await Promise.all([
    VerificationItem.find(filter).sort({ createdAt: status === 'pending' ? 1 : -1 }).skip(skip).limit(limit).populate('user', 'name role phone').lean(),
    VerificationItem.countDocuments(filter),
  ]);
  return { rows: rows.map((r) => serializers.verification(r, { withUser: true })), total };
}

async function adminGet(id) {
  const item = await VerificationItem.findById(id).populate('user', 'name role phone').lean();
  if (!item) throw ApiError.notFound('NOT_FOUND', 'Verification item not found');
  return serializers.verification(item, { withUser: true });
}

async function review(adminId, id, decision, reason) {
  const item = await VerificationItem.findById(id);
  if (!item) throw ApiError.notFound('NOT_FOUND', 'Verification item not found');
  const status = decision === 'approve' ? 'approved' : 'rejected';
  if (item.status === status) return serializers.verification(item); // idempotent repeat
  const claimed = await VerificationItem.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { status, reviewer: adminId, reviewedAt: new Date(), reason: decision === 'reject' ? reason : undefined },
    { new: true },
  );
  if (!claimed) throw ApiError.conflict('INVALID_STATE', `This item was already ${item.status}`);
  await recomputeBadges(claimed.user);
  const label = claimed.type.replace('_', ' ');
  await notifications.notify(
    claimed.user,
    status === 'approved' ? 'verification_approved' : 'verification_rejected',
    status === 'approved' ? 'Verification approved' : 'Verification rejected',
    status === 'approved' ? `Your ${label} item was approved.` : `Your ${label} item was rejected: ${reason}`,
    { verificationId: String(claimed._id), type: claimed.type },
  );
  return serializers.verification(claimed);
}

module.exports = { recomputeBadges, submit, listMine, removeMine, streamFile, adminList, adminGet, review };
