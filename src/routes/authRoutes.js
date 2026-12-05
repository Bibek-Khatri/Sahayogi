'use strict';
const router = require('express').Router();
const c = require('../controllers/authController');
const v = require('../validators/auth');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/authMiddleware');
const { authLimiter, otpLimiter } = require('../middleware/rateLimiters');

router.use(authLimiter);
router.post('/register', otpLimiter, validate({ body: v.register }), c.register);
router.post('/verify-otp', validate({ body: v.verifyOtp }), c.verifyOtp);
router.post('/resend-otp', otpLimiter, validate({ body: v.phoneOnly }), c.resendOtp);
router.post('/login', validate({ body: v.login }), c.login);
router.post('/login-otp/request', otpLimiter, validate({ body: v.loginOtpRequest }), c.loginOtpRequest);
router.post('/login-otp/verify', validate({ body: v.loginOtpVerify }), c.loginOtpVerify);
router.post('/refresh', validate({ body: v.refresh }), c.refresh);
router.post('/logout', validate({ body: v.refresh }), c.logout);
router.post('/forgot-password', otpLimiter, validate({ body: v.phoneOnly }), c.forgotPassword);
router.post('/reset-password', validate({ body: v.resetPassword }), c.resetPassword);
router.post('/change-password', authenticate, validate({ body: v.changePassword }), c.changePassword);

module.exports = router;