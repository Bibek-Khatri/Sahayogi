'use strict';

const NEPAL_OFFSET_MIN = 345; // UTC+05:45
const MS_HOUR = 3600 * 1000;
const MS_DAY = 24 * MS_HOUR;

const addHours = (d, h) => new Date(d.getTime() + h * MS_HOUR);
const addDays = (d, n) => new Date(d.getTime() + n * MS_DAY);

function ageFrom(dob, now = new Date()) {
  const d = new Date(dob);
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age -= 1;
  return age;
}

/** YYYY-MM-DD in Nepal time. */
const nepalDateKey = (d) => new Date(d.getTime() + NEPAL_OFFSET_MIN * 60000).toISOString().slice(0, 10);

/** [start, end) of a Nepal calendar day given YYYY-MM-DD. */
function nepalDayRange(dateStr) {
  const start = new Date(`${dateStr}T00:00:00.000+05:45`);
  return { start, end: new Date(start.getTime() + MS_DAY) };
}

function addInterval(date, frequency, n) {
  const d = new Date(date);
  if (frequency === 'daily') d.setUTCDate(d.getUTCDate() + n);
  else if (frequency === 'weekly') d.setUTCDate(d.getUTCDate() + 7 * n);
  else d.setUTCMonth(d.getUTCMonth() + n);
  return d;
}

module.exports = { addHours, addDays, ageFrom, nepalDateKey, nepalDayRange, addInterval, MS_DAY, MS_HOUR, NEPAL_OFFSET_MIN };
