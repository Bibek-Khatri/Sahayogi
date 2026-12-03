'use strict';
const logger = require('../../utils/logger');

/** Dev provider: prints the OTP in the server log. */
module.exports = {
  name: 'console',
  async send(phone, message) {
    logger.info(`[OTP:console] to ${phone}: ${message}`);
  },
};
