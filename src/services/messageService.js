'use strict';
const mongoose = require('mongoose');
const { Message, Task, Proposal, Booking, User } = require('../models');
const ApiError = require('../utils/ApiError');
const serializers = require('../utils/serializers');
const privacy = require('./privacyService');
const blockService = require('./blockService');
const notifications = require('./notificationService');
const socket = require('./socketService');

const threadKey = (taskId, a, b) => [String(a), String(b)].sort().reduce((acc, id) => `${acc}_${id}`, String(taskId));
const SENDABLE = ['sent', 'shortlisted', 'accepted'];

/**
 * FR-COM-01 / FR-PRO-08: a thread exists only between the task's customer and a helper who has a proposal on it
 * (which includes the accepted helper after booking).
 */
async function assertThread(meId, taskId, otherId, { sending = false } = {}) {
  if (String(meId) === String(otherId)) throw ApiError.badRequest('INVALID_RECIPIENT', 'You cannot message yourself');
  const task = await Task.findById(taskId).select('customer title').lean();
  if (!task) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  const customerId = String(task.customer);
  if (![String(meId), String(otherId)].includes(customerId)) throw ApiError.forbidden('NOT_PARTICIPANT', 'Messages are only between the task customer and a helper with a proposal');
  const helperId = String(meId) === customerId ? String(otherId) : String(meId);
  const proposal = await Proposal.findOne({ task: taskId, helper: helperId }).select('status').lean();
  if (!proposal) throw ApiError.forbidden('NOT_PARTICIPANT', 'Messages are only between the task customer and a helper with a proposal');
  if (sending) {
    const other = await User.findById(otherId).select('status').lean();
    if (!other || other.status !== 'active') throw ApiError.forbidden('USER_UNAVAILABLE', 'This user is not available');
    if (await blockService.isBlocked(meId, otherId)) throw ApiError.forbidden('BLOCKED', 'You cannot message this user');
    if (!SENDABLE.includes(proposal.status)) throw ApiError.forbidden('CONVERSATION_CLOSED', 'This proposal is closed, so the conversation is read-only');
  }
  return { task, customerId, helperId };
}

async function send(user, taskId, { to, text }) {
  const task = await Task.findById(taskId).select('customer').lean();
  if (!task) throw ApiError.notFound('TASK_NOT_FOUND', 'Task not found');
  const isCustomer = String(task.customer) === user.id;
  if (isCustomer && !to) throw ApiError.badRequest('RECIPIENT_REQUIRED', 'Choose which helper to message ("to")');
  const receiver = isCustomer ? to : String(task.customer);
  if (!isCustomer && to && to !== receiver) throw ApiError.forbidden('NOT_PARTICIPANT', 'Helpers can only message the task customer');
  const { customerId, helperId } = await assertThread(user.id, taskId, receiver, { sending: true });
  const booking = await Booking.findOne({ task: taskId, customer: customerId, helper: helperId, status: { $ne: 'cancelled' } }).select('_id').lean();
  const m = await Message.create({ task: taskId, booking: booking ? booking._id : undefined, thread: threadKey(taskId, user.id, receiver), sender: user.id, receiver, text });
  const dto = serializers.message(m.toObject());
  socket.emitToUser(receiver, 'message:new', dto);
  socket.emitToUser(user.id, 'message:new', dto);
  await notifications.notify(receiver, 'message', user.name, text.length > 80 ? `${text.slice(0, 77)}...` : text, { taskId, messageId: dto.id, from: user.id });
  return dto;
}

async function list(user, taskId, withId, { skip, limit }) {
  await assertThread(user.id, taskId, withId);
  const filter = { thread: threadKey(taskId, user.id, withId) };
  const [rows, total] = await Promise.all([Message.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(), Message.countDocuments(filter)]);
  return { rows: rows.map(serializers.message), total };
}

async function markRead(user, taskId, withId) {
  await assertThread(user.id, taskId, withId);
  const r = await Message.updateMany({ thread: threadKey(taskId, user.id, withId), receiver: user.id, readAt: { $exists: false } }, { $set: { readAt: new Date() } });
  return { updated: r.modifiedCount };
}

/** Inbox: latest message per thread with unread counts; threads with blocked users are hidden. */
async function conversations(user, { skip, limit }) {
  const me = new mongoose.Types.ObjectId(user.id);
  const blocked = (await blockService.blockedEitherWay(user.id)).map((id) => new mongoose.Types.ObjectId(id));
  const [agg] = await Message.aggregate([
    { $match: { $or: [{ sender: me }, { receiver: me }], sender: { $nin: blocked }, receiver: { $nin: blocked } } },
    { $sort: { createdAt: -1, _id: -1 } },
    { $group: { _id: '$thread', last: { $first: '$$ROOT' }, unread: { $sum: { $cond: [{ $and: [{ $eq: ['$receiver', me] }, { $eq: [{ $ifNull: ['$readAt', null] }, null] }] }, 1, 0] } } } },
    { $sort: { 'last.createdAt': -1 } },
    { $facet: { rows: [{ $skip: skip }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ]);
  const rows = agg.rows;
  const otherId = (r) => String(r.last.sender) === user.id ? r.last.receiver : r.last.sender;
  const [users, tasks, ctx] = await Promise.all([
    User.find({ _id: { $in: rows.map(otherId) } }).lean(),
    Task.find({ _id: { $in: rows.map((r) => r.last.task) } }).select('title category status customer').lean(),
    privacy.context(user),
  ]);
  const U = new Map(users.map((u) => [String(u._id), u])); const T = new Map(tasks.map((t) => [String(t._id), t]));
  return {
    total: agg.total[0] ? agg.total[0].n : 0,
    rows: rows.map((r) => ({
      taskId: String(r.last.task),
      task: T.get(String(r.last.task)) ? { id: String(r.last.task), title: T.get(String(r.last.task)).title, category: T.get(String(r.last.task)).category, status: T.get(String(r.last.task)).status } : null,
      with: serializers.user(U.get(String(otherId(r))), ctx),
      lastMessage: serializers.message(r.last),
      unreadCount: r.unread,
    })),
  };
}

module.exports = { send, list, markRead, conversations, threadKey };
