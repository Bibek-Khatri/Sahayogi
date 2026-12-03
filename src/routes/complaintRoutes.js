'use strict';
const router = require('express').Router();
const c = require('../controllers/complaintController');
const v = require('../validators/complaint');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(authenticate, requireRole('customer', 'helper'));
router.post('/', validate({ body: v.create }), c.create);
router.get('/mine', validate({ query: v.mine }), c.mine);

module.exports = router;
