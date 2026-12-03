'use strict';
const env = require('../../config/environment');
const ApiError = require('../../utils/ApiError');

/** Optional Sparrow SMS adapter (activated by SMS_PROVIDER=sparrow + SPARROW_TOKEN). */
module.exports = {
  name: 'sparrow',
  async send(phone, message) {
    const res = await fetch('https://api.sparrowsms.com/v2/sms/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: env.SPARROW_TOKEN, from: env.SPARROW_FROM, to: phone.replace('+977', ''), text: message }),
    });
    if (!res.ok) throw new ApiError(502, 'SMS_FAILED', 'Could not send the SMS, please try again');
  },
};
