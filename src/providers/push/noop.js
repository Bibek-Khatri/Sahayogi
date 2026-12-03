'use strict';

/** No-op push provider. Replace with an FCM implementation later without touching callers. */
module.exports = { name: 'noop', async send() { return false; } };
