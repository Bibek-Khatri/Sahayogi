'use strict';
const router = require('express').Router();
const c = require('../controllers/bookingController');
const { paginationQuery } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(authenticate);
router.get('/history', requireRole('customer', 'helper'), validate({ query: paginationQuery }), c.history);

module.exports = router;
