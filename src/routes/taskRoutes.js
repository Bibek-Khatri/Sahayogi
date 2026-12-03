'use strict';
const router = require('express').Router();
const c = require('../controllers/taskController');
const v = require('../validators/task');
const { idParam } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

router.use(authenticate);
router.post('/', requireRole('customer'), validate({ body: v.create }), c.create);
router.get('/mine', requireRole('customer'), validate({ query: v.mine }), c.mine);
router.get('/open', requireRole('helper'), validate({ query: v.feed }), c.feed);
router.get('/:id', validate({ params: idParam }), c.get);
router.patch('/:id', requireRole('customer'), validate({ params: idParam, body: v.update }), c.update);
router.post('/:id/cancel', requireRole('customer'), validate({ params: idParam }), c.cancel);
router.post('/:id/invite/:helperId', requireRole('customer'), validate({ params: v.inviteParams }), c.invite);
router.post('/:id/proposals', requireRole('helper'), validate({ params: idParam, body: v.proposalCreate }), c.propose);
router.get('/:id/proposals', requireRole('customer', 'admin'), validate({ params: idParam, query: v.proposalList }), c.proposals);

module.exports = router;
