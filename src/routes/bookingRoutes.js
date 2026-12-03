'use strict';
const router = require('express').Router();
const c = require('../controllers/bookingController');
const v = require('../validators/booking');
const { idParam } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { makeUpload, IMAGES } = require('../middleware/upload');

const proofUpload = makeUpload({ field: 'photo', subdir: (req) => `proof/${req.params.id}`, mimes: IMAGES });
const party = requireRole('customer', 'helper');

router.use(authenticate);
router.get('/', party, validate({ query: v.list }), c.list);
router.get('/:id', validate({ params: idParam }), c.get);
router.post('/:id/status', requireRole('helper'), validate({ params: idParam, body: v.status }), c.status);
router.post('/:id/notes', party, validate({ params: idParam, body: v.note }), c.note);
router.post('/:id/proof', requireRole('helper'), validate({ params: idParam }), proofUpload, c.proof);
router.get('/:id/proof/:index', validate({ params: v.proofParams }), c.proofFile);
router.post('/:id/confirm', requireRole('customer'), validate({ params: idParam }), c.confirm);
router.post('/:id/report-problem', requireRole('customer'), validate({ params: idParam, body: v.reportProblem }), c.reportProblem);
router.post('/:id/cancel', party, validate({ params: idParam, body: v.cancel }), c.cancel);
router.patch('/:id/payment-method', requireRole('customer'), validate({ params: idParam, body: v.paymentMethod }), c.paymentMethod);
router.post('/:id/payment/received', requireRole('helper'), validate({ params: idParam }), c.paymentReceived);
router.get('/:id/receipt', validate({ params: idParam }), c.receipt);
router.post('/:id/review', requireRole('customer'), validate({ params: idParam, body: v.review }), c.review);
router.post('/:id/rate-customer', requireRole('helper'), validate({ params: idParam, body: v.review }), c.rateCustomer);

module.exports = router;
