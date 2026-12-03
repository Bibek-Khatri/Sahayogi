'use strict';
const cron = require('node-cron');
const { Task, Proposal } = require('../models');
const logger = require('../utils/logger');
const notifications = require('./notificationService');
const bookings = require('./bookingService');

/** FR-TSK-05/06: expire open tasks whose start time passed or whose expiry date passed. Returns the count. */
async function expireTasks(now = new Date()) {
  const due = await Task.find({ status: 'open', $or: [{ scheduledAt: { $lte: now } }, { expiresAt: { $lte: now } }] }).select('_id customer title').lean();
  let count = 0;
  for (const t of due) {
    const claimed = await Task.findOneAndUpdate({ _id: t._id, status: 'open' }, { status: 'expired' });
    if (claimed) {
      count += 1;
      await Proposal.updateMany({ task: t._id, status: { $in: ['sent', 'shortlisted'] } }, { status: 'declined' });
      await notifications.notify(t.customer, 'task_expired', 'Task expired', `"${t.title}" received no accepted proposal and has expired.`, { taskId: String(t._id) });
    }
  }
  return count;
}

let tasks = [];
/** Starts the cron jobs (server only; tests call the functions directly). */
function start() {
  const safe = (name, fn) => () => fn().catch((err) => logger.error(`job ${name} failed: ${err.message}`));
  tasks = [
    cron.schedule('*/5 * * * *', safe('expireTasks', expireTasks)),
    cron.schedule('*/10 * * * *', safe('autoConfirm', () => bookings.autoConfirmOverdue())),
  ];
}
const stop = () => { tasks.forEach((t) => t.stop()); tasks = []; };

module.exports = { expireTasks, autoConfirm: bookings.autoConfirmOverdue, start, stop };
