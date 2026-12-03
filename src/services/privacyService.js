'use strict';
const { Booking } = require('../models');

/**
 * Builds the viewer's privacy context (NFR-PRI-02). A counterpart's phone and a task's address
 * are revealed only while a non-cancelled booking links the viewer to that user / task.
 */
async function context(viewer) {
  const viewerId = String(viewer.id);
  const isAdmin = viewer.role === 'admin';
  const contactIds = new Set();
  const taskIds = new Set();
  if (!isAdmin) {
    const bookings = await Booking.find({ status: { $ne: 'cancelled' }, $or: [{ customer: viewerId }, { helper: viewerId }] })
      .select('task customer helper').lean();
    bookings.forEach((b) => {
      taskIds.add(String(b.task));
      contactIds.add(String(b.customer) === viewerId ? String(b.helper) : String(b.customer));
    });
  }
  return {
    viewerId,
    isAdmin,
    canSeeContact: (userId) => isAdmin || contactIds.has(String(userId)),
    canSeeTaskAddress: (task) => isAdmin || String(task.customer && task.customer._id ? task.customer._id : task.customer) === viewerId || taskIds.has(String(task._id)),
  };
}

module.exports = { context };
