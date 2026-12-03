'use strict';
const { z } = require('zod');
const { LIMITS } = require('../config/constants');
const { objectId, trimmed, withPaging, paginationQuery } = require('./common');

const taskParams = z.object({ taskId: objectId });
const send = z.object({ to: objectId.optional(), text: trimmed(1, LIMITS.CHAT_MAX) });
const listQuery = withPaging({ with: objectId });
const read = z.object({ taskId: objectId, with: objectId });
const notificationList = withPaging({ unread: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });

module.exports = { taskParams, send, listQuery, read, paginationQuery, notificationList };
