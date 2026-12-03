'use strict';

/** BR-02/03: commission = round(price x rate); payout = price - commission. Integers in NPR. */
function splitPayment(price, rate) {
  const commissionAmount = Math.round(Number((price * rate).toFixed(6)));
  return { commissionAmount, helperPayout: price - commissionAmount };
}

module.exports = { splitPayment };
