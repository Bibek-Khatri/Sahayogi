'use strict';
const router = require('express').Router();
const c = require('../controllers/messageController');
const v = require('../validators/message');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');

const party = [authenticate, requireRole('customer', 'helper')];

router.get('/conversations', party, validate({ query: v.paginationQuery }), c.conversations);
router.get('/tasks/:taskId/messages', party, validate({ params: v.taskParams, query: v.listQuery }), c.list);
router.post('/tasks/:taskId/messages', party, validate({ params: v.taskParams, body: v.send }), c.send);
router.post('/messages/read', party, validate({ body: v.read }), c.read);

module.exports = router;
