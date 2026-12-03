'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, list } = require('../utils/responseHandler');
const admin = require('../services/adminService');

const paged = (res, { rows, total }, q) => list(res, rows, { page: q.page, limit: q.limit, total });

module.exports = {
  dashboard: asyncHandler(async (_req, res) => ok(res, await admin.dashboard())),
  users: asyncHandler(async (req, res) => paged(res, await admin.listUsers(req.query), req.query)),
  user: asyncHandler(async (req, res) => ok(res, await admin.getUser(req.params.id))),
  suspend: asyncHandler(async (req, res) => ok(res, await admin.setSuspended(req.user.id, req.params.id, true, req.body.reason))),
  reactivate: asyncHandler(async (req, res) => ok(res, await admin.setSuspended(req.user.id, req.params.id, false))),
  complaints: asyncHandler(async (req, res) => paged(res, await admin.listComplaints(req.query), req.query)),
  updateComplaint: asyncHandler(async (req, res) => ok(res, await admin.updateComplaint(req.user.id, req.params.id, req.body))),
  tasks: asyncHandler(async (req, res) => paged(res, await admin.listTasks(req.query), req.query)),
  proposals: asyncHandler(async (req, res) => paged(res, await admin.listProposals(req.query), req.query)),
  bookings: asyncHandler(async (req, res) => paged(res, await admin.listBookings(req.query), req.query)),
  payments: asyncHandler(async (req, res) => paged(res, await admin.listPayments(req.query), req.query)),
  getSettings: asyncHandler(async (_req, res) => ok(res, await admin.getSettingsView())),
  updateSettings: asyncHandler(async (req, res) => ok(res, await admin.updateSettings(req.body))),
  privateReviews: asyncHandler(async (req, res) => paged(res, await admin.privateReviews(req.query), req.query)),
  activity: asyncHandler(async (req, res) => paged(res, await admin.activity(req.query), req.query)),
};
