'use strict';
const router = require('express').Router();
const c = require('../controllers/metaController');

router.get('/config', c.config);

module.exports = router;
