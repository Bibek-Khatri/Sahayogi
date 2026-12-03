'use strict';
const router = require('express').Router();
const c = require('../controllers/proposalController');
const v = require('../validators/task');
const { idParam } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(authenticate);
router.get('/mine', requireRole('helper'), validate({ query: v.proposalMine }), c.mine);
router.patch('/:id', requireRole('helper'), validate({ params: idParam, body: v.proposalUpdate }), c.update);
router.post('/:id/withdraw', requireRole('helper'), validate({ params: idParam }), c.withdraw);
router.post('/:id/shortlist', requireRole('customer'), validate({ params: idParam }), c.shortlist);
router.post('/:id/decline', requireRole('customer'), validate({ params: idParam }), c.decline);
router.post('/:id/accept', requireRole('customer'), validate({ params: idParam }), c.accept);

module.exports = router;
