'use strict';
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { ok, list, withMeta } = require('../utils/responseHandler');
const { streamStored } = require('../utils/files');
const bookings = require('../services/bookingService');
const payments = require('../services/paymentService');
const reviews = require('../services/reviewService');

const skipOf = ({ page, limit }) => (page - 1) * limit;

module.exports = {
  list: asyncHandler(async (req, res) => {
    const { rows, total } = await bookings.list(req.user, { ...req.query, skip: skipOf(req.query) });
    return list(res, rows, { page: req.query.page, limit: req.query.limit, total });
  }),
  get: asyncHandler(async (req, res) => ok(res, await bookings.get(req.user, req.params.id))),
  status: asyncHandler(async (req, res) => ok(res, await bookings.advance(req.user, req.params.id, req.body))),
  note: asyncHandler(async (req, res) => ok(res, await bookings.addNote(req.user, req.params.id, req.body.text))),
  proof: asyncHandler(async (req, res) => ok(res, await bookings.addProof(req.user, req.params.id, (req.uploaded || [])[0]))),
  proofFile: asyncHandler(async (req, res) => {
    const rel = await bookings.proofPath(req.user, req.params.id, req.params.index);
    if (!streamStored(res, rel)) throw ApiError.notFound('NOT_FOUND', 'Photo not found');
  }),
  confirm: asyncHandler(async (req, res) => ok(res, await bookings.confirm(req.user, req.params.id))),
  reportProblem: asyncHandler(async (req, res) => ok(res, await bookings.reportProblem(req.user, req.params.id, req.body))),
  cancel: asyncHandler(async (req, res) => ok(res, await bookings.cancel(req.user, req.params.id, req.body))),
  paymentMethod: asyncHandler(async (req, res) => {
    await payments.setMethod(req.user, req.params.id, req.body);
    return ok(res, await bookings.get(req.user, req.params.id));
  }),
  paymentReceived: asyncHandler(async (req, res) => {
    await payments.markReceived(req.user, req.params.id);
    return ok(res, await bookings.get(req.user, req.params.id));
  }),
  receipt: asyncHandler(async (req, res) => ok(res, await payments.receipt(req.user, req.params.id))),
  review: asyncHandler(async (req, res) => ok(res, await reviews.reviewHelper(req.user, req.params.id, req.body), 201)),
  rateCustomer: asyncHandler(async (req, res) => ok(res, await reviews.rateCustomer(req.user, req.params.id, req.body), 201)),
  history: asyncHandler(async (req, res) => {
    const { total, data } = await payments.history(req.user, { ...req.query, skip: skipOf(req.query) });
    return withMeta(res, data, { page: req.query.page, limit: req.query.limit, total });
  }),
  helperReviews: asyncHandler(async (req, res) => {
    const { rows, total } = await reviews.listForHelper(req.params.id, { skip: skipOf(req.query) });
    return list(res, rows, { page: req.query.page, limit: req.query.limit, total });
  }),
};
