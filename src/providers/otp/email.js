'use strict';
const env = require('../../config/environment');
const ApiError = require('../../utils/ApiError');
const logger = require('../../utils/logger');

/** Sends OTP mail through an HTTPS API (SMTP ports are blocked on free hosts such as Render). */
async function post(url, headers, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  } catch (err) {
    logger.error(`Email provider unreachable: ${err.message}`);
    throw new ApiError(502, 'EMAIL_FAILED', 'Could not send the email, please try again');
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    logger.error(`Email provider rejected the request: HTTP ${res.status} ${detail.slice(0, 300)}`);
    throw new ApiError(502, 'EMAIL_FAILED', 'Could not send the email, please try again');
  }
}

module.exports = {
  name: 'email',
  /** @param {string} to e-mail address  @param {string} subject  @param {string} text */
  async send(to, subject, text) {
    if (env.EMAIL_PROVIDER === 'brevo') {
      return post('https://api.brevo.com/v3/smtp/email', { 'api-key': env.EMAIL_API_KEY }, {
        sender: { name: env.EMAIL_FROM_NAME, email: env.EMAIL_FROM }, to: [{ email: to }], subject, textContent: text,
      });
    }
    if (env.EMAIL_PROVIDER === 'resend') {
      return post('https://api.resend.com/emails', { Authorization: `Bearer ${env.EMAIL_API_KEY}` }, {
        from: `${env.EMAIL_FROM_NAME} <${env.EMAIL_FROM}>`, to: [to], subject, text,
      });
    }
    throw new ApiError(500, 'EMAIL_NOT_CONFIGURED', 'Email delivery is not configured');
  },
};