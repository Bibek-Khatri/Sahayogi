'use strict';
const asyncHandler = require('../utils/asyncHandler');
const { ok } = require('../utils/responseHandler');
const C = require('../config/constants');
const { getSettings } = require('../services/settingsService');

module.exports = {
  config: asyncHandler(async (_req, res) => {
    const s = await getSettings();
    return ok(res, {
      currency: 'NPR',
      categories: C.CATEGORY_KEYS.map((key) => ({ key, label: C.CATEGORIES[key].label, icon: C.CATEGORIES[key].icon, requiredBadges: C.CATEGORIES[key].requiredBadges })),
      badges: C.BADGES.map((key) => ({ key, label: C.BADGE_LABELS[key] })),
      areas: C.AREAS,
      paymentMethods: C.PAYMENT_METHODS,
      walletProviders: C.WALLET_PROVIDERS,
      frequencies: C.FREQUENCIES,
      statuses: { task: C.TASK_STATUSES, proposal: C.PROPOSAL_STATUSES, booking: C.BOOKING_STATUSES, payment: C.PAYMENT_STATUSES },
      disclaimer: C.DISCLAIMER,
      settings: { commissionRate: s.commissionRate, commissionRange: [C.LIMITS.COMMISSION_MIN, C.LIMITS.COMMISSION_MAX], proposalLimit: s.proposalLimit, taskExpiryDays: s.taskExpiryDays },
      limits: { minPrice: C.LIMITS.MIN_PRICE, proposalMessageMax: C.LIMITS.PROPOSAL_MESSAGE_MAX, taskDescriptionMax: C.LIMITS.TASK_DESCRIPTION_MAX, chatMax: C.LIMITS.CHAT_MAX, autoConfirmHours: C.LIMITS.AUTO_CONFIRM_HOURS, minHelperAge: C.LIMITS.MIN_HELPER_AGE },
    });
  }),
};
