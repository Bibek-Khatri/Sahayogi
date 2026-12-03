'use strict';
const { Notification, User } = require('../models');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const serializers = require('../utils/serializers');
const socket = require('./socketService');
const push = require('./pushService');

const deliver = (n) => {
  socket.emitToUser(n.user, 'notification:new', serializers.notification(n));
  push.send(String(n.user), { title: n.title, body: n.body, data: n.data }).catch(() => {});
};

/** Stores an in-app notification and delivers it in real time. Never throws into the caller's flow. */
async function notify(userId, type, title, body = '', data = {}) {
  try {
    const n = await Notification.create({ user: userId, type, title, body, data });
    deliver(n.toObject());
    return n;
  } catch (err) {
    logger.warn(`notify failed: ${err.message}`);
    return null;
  }
}

async function notifyMany(userIds, type, title, body = '', data = {}) {
  if (!userIds.length) return [];
  try {
    const docs = await Notification.insertMany([...new Set(userIds.map(String))].map((user) => ({ user, type, title, body, data })));
    docs.forEach((d) => deliver(d.toObject()));
    return docs;
  } catch (err) {
    logger.warn(`notifyMany failed: ${err.message}`);
    return [];
  }
}

async function notifyAdmins(type, title, body, data) {
  const admins = await User.find({ role: 'admin', status: 'active' }).select('_id').lean();
  return notifyMany(admins.map((a) => a._id), type, title, body, data);
}

async function list(userId, { skip, limit, unread }) {
  const filter = { user: userId, ...(unread ? { readAt: { $exists: false } } : {}) };
  const [rows, total] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Notification.countDocuments(filter),
  ]);
  return { rows: rows.map(serializers.notification), total };
}

async function markRead(userId, id) {
  const n = await Notification.findOneAndUpdate({ _id: id, user: userId }, { $set: { readAt: new Date() } }, { new: true }).lean();
  if (!n) throw ApiError.notFound('NOT_FOUND', 'Notification not found');
  return serializers.notification(n);
}

async function markAllRead(userId) {
  const r = await Notification.updateMany({ user: userId, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  return { updated: r.modifiedCount };
}

const unreadCount = async (userId) => ({ count: await Notification.countDocuments({ user: userId, readAt: { $exists: false } }) });

module.exports = { notify, notifyMany, notifyAdmins, list, markRead, markAllRead, unreadCount };
