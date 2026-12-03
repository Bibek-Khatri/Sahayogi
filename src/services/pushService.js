'use strict';
const provider = require('../providers/push/noop');

/** Push interface: swap the provider (e.g. FCM) without touching callers. */
module.exports = { send: (userId, payload) => provider.send(userId, payload) };
