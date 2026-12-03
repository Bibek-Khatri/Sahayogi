'use strict';
const { BADGE_REQUIREMENTS } = require('../config/constants');

/** BR-06: required badges for the category that the helper does not hold. */
const missingBadges = (badges = {}, category) => BADGE_REQUIREMENTS[category].filter((b) => !badges[b]);

module.exports = { missingBadges };
