'use strict';
const express = require('express');

const router = express.Router();
router.use('/meta', require('./metaRoutes'));
router.use('/auth', require('./authRoutes'));
router.use('/users', require('./userRoutes'));
router.use('/helpers', require('./helperRoutes'));
router.use('/verification', require('./verificationRoutes'));
router.use('/tasks', require('./taskRoutes'));
router.use('/proposals', require('./proposalRoutes'));
router.use('/bookings', require('./bookingRoutes'));
router.use('/payments', require('./paymentRoutes'));
router.use('/notifications', require('./notificationRoutes'));
router.use('/complaints', require('./complaintRoutes'));
router.use('/', require('./messageRoutes'));
router.use('/admin', require('./adminRoutes'));

module.exports = router;
