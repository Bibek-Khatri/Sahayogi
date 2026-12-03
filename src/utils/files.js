'use strict';
const fs = require('fs');
const path = require('path');
const env = require('../config/environment');

const safeUnlink = (p) => { try { if (p) fs.unlinkSync(p); } catch { /* already gone */ } };
const removeFiles = (files = []) => files.forEach((f) => safeUnlink(f.path || f));

/** Resolves a stored relative path inside the upload root, refusing traversal. */
function resolveStored(rel) {
  const abs = path.resolve(env.uploadRoot, rel);
  if (!abs.startsWith(path.resolve(env.uploadRoot) + path.sep)) return null;
  return abs;
}
const toRelative = (abs) => path.relative(env.uploadRoot, abs).split(path.sep).join('/');

function ensureUploadDirs() {
  ['avatars', 'verification', 'proof'].forEach((d) => fs.mkdirSync(path.join(env.uploadRoot, d), { recursive: true }));
}

module.exports = { safeUnlink, removeFiles, resolveStored, toRelative, ensureUploadDirs };

const MIME_BY_EXT = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const mimeFor = (p) => MIME_BY_EXT[path.extname(p).toLowerCase()] || 'application/octet-stream';

/** Streams a stored file through the API (never via a static folder). */
function streamStored(res, rel, { cache = 'private, no-store' } = {}) {
  const abs = resolveStored(rel);
  if (!abs || !fs.existsSync(abs)) return false;
  res.setHeader('Content-Type', mimeFor(abs));
  res.setHeader('Cache-Control', cache);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  fs.createReadStream(abs).pipe(res);
  return true;
}

module.exports.mimeFor = mimeFor;
module.exports.streamStored = streamStored;
