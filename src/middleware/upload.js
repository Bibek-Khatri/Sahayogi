'use strict';
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { v4: uuid } = require('uuid');
const env = require('../config/environment');
const ApiError = require('../utils/ApiError');
const { removeFiles } = require('../utils/files');

const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/webp': (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP',
  'application/pdf': (b) => b.slice(0, 4).toString() === '%PDF',
};

/** Do not trust the client mime type: check the file's magic bytes. */
function signatureOk(file) {
  const fd = fs.openSync(file.path, 'r');
  const buf = Buffer.alloc(12);
  fs.readSync(fd, buf, 0, 12, 0);
  fs.closeSync(fd);
  return SIGNATURES[file.mimetype](buf);
}

function translate(err) {
  if (err instanceof ApiError) return err;
  if (err.code === 'LIMIT_FILE_SIZE') return new ApiError(413, 'FILE_TOO_LARGE', `File exceeds ${env.MAX_UPLOAD_MB} MB`);
  if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return ApiError.badRequest('TOO_MANY_FILES', 'Too many files or unexpected field name');
  return ApiError.badRequest('UPLOAD_ERROR', err.message);
}

/** makeUpload({ field, maxCount, subdir(req), mimes }) -> middleware setting req.uploaded (array). */
function makeUpload({ field, maxCount = 1, subdir, mimes = Object.keys(EXT) }) {
  const storage = multer.diskStorage({
    destination: (req, _file, cb) => {
      const dir = path.join(env.uploadRoot, subdir(req));
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => cb(null, `${uuid()}${EXT[file.mimetype]}`),
  });
  const m = multer({
    storage,
    limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: maxCount },
    fileFilter: (_req, file, cb) => (mimes.includes(file.mimetype)
      ? cb(null, true)
      : cb(ApiError.badRequest('UNSUPPORTED_FILE_TYPE', 'Only JPEG, PNG, WebP or PDF files are allowed'))),
  });
  const handler = maxCount === 1 ? m.single(field) : m.array(field, maxCount);
  return (req, res, next) => handler(req, res, (err) => {
    if (err) return next(translate(err));
    const files = req.files || (req.file ? [req.file] : []);
    req.uploaded = files;
    if (files.some((f) => !signatureOk(f))) {
      removeFiles(files);
      req.uploaded = [];
      return next(ApiError.badRequest('INVALID_FILE', 'File content does not match its type'));
    }
    return next();
  });
}

module.exports = { makeUpload, IMAGES };
