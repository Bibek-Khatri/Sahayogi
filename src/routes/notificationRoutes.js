'use strict';
const router = require('express').Router();
const c = require('../controllers/notificationController');
const v = require('../validators/message');
const { idParam } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');

router.use(authenticate);
router.get('/', validate({ query: v.notificationList }), c.list);
router.get('/unread-count', c.unreadCount);
router.post('/read-all', c.readAll);
router.post('/:id/read', validate({ params: idParam }), c.read);

module.exports = router;
