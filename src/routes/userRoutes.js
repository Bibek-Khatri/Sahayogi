'use strict';
const router = require('express').Router();
const c = require('../controllers/userController');
const v = require('../validators/user');
const { idParam, paginationQuery } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { makeUpload, IMAGES } = require('../middleware/upload');

const avatarUpload = makeUpload({ field: 'avatar', subdir: () => 'avatars', mimes: IMAGES });

router.use(authenticate);
router.get('/me', c.getMe);
router.patch('/me', validate({ body: v.updateMe }), c.updateMe);
router.post('/me/avatar', avatarUpload, c.setAvatar);
router.delete('/me', validate({ body: v.deleteMe }), c.deleteMe);
router.get('/me/blocked', validate({ query: paginationQuery }), c.listBlocked);
router.get('/:id/public', validate({ params: idParam }), c.publicProfile);
router.get('/:id/avatar', validate({ params: idParam }), c.avatar);
router.post('/:id/block', validate({ params: idParam }), c.block);
router.delete('/:id/block', validate({ params: idParam }), c.unblock);

module.exports = router;
