'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok, created } = require('../utils/responseHandler');
const auth = require('../services/authService');

module.exports = {
  register: asyncHandler(async (req, res) => created(res, await auth.register(req.body))),
  verifyOtp: asyncHandler(async (req, res) => ok(res, await auth.verifyRegistration(req.body))),
  resendOtp: asyncHandler(async (req, res) => ok(res, await auth.resendOtp(req.body))),
  login: asyncHandler(async (req, res) => ok(res, await auth.login(req.body))),
  loginOtpRequest: asyncHandler(async (req, res) => ok(res, await auth.requestLoginOtp(req.body))),
  loginOtpVerify: asyncHandler(async (req, res) => ok(res, await auth.verifyLoginOtp(req.body))),
  refresh: asyncHandler(async (req, res) => ok(res, await auth.refresh(req.body.refreshToken))),
  logout: asyncHandler(async (req, res) => ok(res, await auth.logout(req.body.refreshToken))),
  forgotPassword: asyncHandler(async (req, res) => ok(res, await auth.forgotPassword(req.body))),
  resetPassword: asyncHandler(async (req, res) => ok(res, await auth.resetPassword(req.body))),
  changePassword: asyncHandler(async (req, res) => ok(res, await auth.changePassword(req.user.id, req.body))),
};
