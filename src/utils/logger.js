'use strict';
const silent = () => process.env.NODE_ENV === 'test' && !process.env.LOG_IN_TESTS;
const stamp = (level) => `[${new Date().toISOString()}] ${level}`;

module.exports = {
  info: (...a) => { if (!silent()) console.log(stamp('INFO'), ...a); },
  warn: (...a) => { if (!silent()) console.warn(stamp('WARN'), ...a); },
  error: (...a) => { if (!silent()) console.error(stamp('ERROR'), ...a); },
};
