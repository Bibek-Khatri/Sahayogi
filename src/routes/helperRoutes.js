'use strict';
const router = require('express').Router();
const c = require('../controllers/helperController');
const bookingController = require('../controllers/bookingController');
const v = require('../validators/helper');
const { idParam, paginationQuery } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(authenticate);
router.get('/me', requireRole('helper'), c.getMine);
router.patch('/me', requireRole('helper'), validate({ body: v.updateProfile }), c.updateMine);
router.get('/:id', validate({ params: idParam }), c.getPublic);
router.get('/:id/reviews', validate({ params: idParam, query: paginationQuery }), bookingController.helperReviews);

module.exports = router;
