'use strict';
const router = require('express').Router();
const c = require('../controllers/verificationController');
const v = require('../validators/verification');
const { idParam, paginationQuery } = require('../validators/common');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { requireRole } = require('../middleware/roleMiddleware');
const { makeUpload } = require('../middleware/upload');
const { LIMITS } = require('../config/constants');

const upload = makeUpload({ field: 'files', maxCount: LIMITS.MAX_VERIFICATION_FILES, subdir: (req) => `verification/${req.user.id}` });

router.use(authenticate);
router.get('/me', validate({ query: paginationQuery }), c.listMine);
router.post('/', requireRole('customer', 'helper'), upload, validate({ body: v.submit }), c.submit);
router.get('/files/:itemId/:fileIndex', validate({ params: v.fileParams }), c.file);
router.delete('/:id', requireRole('customer', 'helper'), validate({ params: idParam }), c.remove);

module.exports = router;
