'use strict';
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const env = require('../config/environment');
const { User } = require('../models');
const logger = require('../utils/logger');

let io = null;
const room = (userId) => `user:${userId}`;

/** Socket.IO on the same HTTP server; JWT access token in handshake.auth.token. One room per user. */
function init(httpServer) {
  io = new Server(httpServer, { cors: { origin: env.CORS_ORIGIN === '*' ? true : env.CORS_ORIGIN.split(',') } });
  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth && socket.handshake.auth.token)
        || (socket.handshake.headers.authorization || '').replace(/^Bearer /, '');
      const payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
      const user = payload.type === 'access' ? await User.findById(payload.sub).select('status').lean() : null;
      if (!user || user.status !== 'active') throw new Error('unauthorized');
      socket.data.userId = String(payload.sub);
      return next();
    } catch {
      return next(new Error('UNAUTHORIZED'));
    }
  });
  io.on('connection', (socket) => {
    socket.join(room(socket.data.userId));
    logger.info(`socket connected user=${socket.data.userId}`);
  });
  return io;
}

/** No-op when sockets are not initialised (tests, scripts). */
function emitToUser(userId, event, payload) {
  if (io) io.to(room(userId)).emit(event, payload);
}

async function close() {
  if (io) { await io.close(); io = null; }
}

module.exports = { init, emitToUser, close };
