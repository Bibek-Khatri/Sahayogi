'use strict';
const { z } = require('zod');
const { phone, password, otpCode, dateOnly, area, category, trimmed } = require('./common');

const common = { name: trimmed(2, 80), phone, password, email: z.string().trim().email().max(120).optional() };

const register = z.discriminatedUnion('role', [
  z.object({ role: z.literal('customer'), ...common, dateOfBirth: dateOnly.optional(), area: area.optional() }),
  z.object({
    role: z.literal('helper'),
    ...common,
    dateOfBirth: dateOnly,
    serviceAreas: z.array(area).min(1).max(10),
    skills: z.array(category).min(1).max(10),
  }),
]);

const verifyOtp = z.object({ phone, code: otpCode });
const phoneOnly = z.object({ phone });
// Login accepts a phone number OR an email address (exactly one is enough).
const email = z.string().trim().toLowerCase().email().max(120);
const identity = { phone: phone.optional(), email: email.optional() };
const hasIdentity = (d) => !!d.phone || !!d.email;
const identityMsg = { message: 'Enter a phone number or an email address', path: ['phone'] };
const login = z.object({ ...identity, password: z.string().min(1).max(72) }).refine(hasIdentity, identityMsg);
const loginOtpRequest = z.object(identity).refine(hasIdentity, identityMsg);
const loginOtpVerify = z.object({ ...identity, code: otpCode }).refine(hasIdentity, identityMsg);
const refresh = z.object({ refreshToken: z.string().min(10) });
const resetPassword = z.object({ phone, code: otpCode, newPassword: password });
const changePassword = z.object({ currentPassword: z.string().min(1).max(72), newPassword: password });

module.exports = { register, verifyOtp, phoneOnly, login, loginOtpRequest, loginOtpVerify, refresh, resetPassword, changePassword };