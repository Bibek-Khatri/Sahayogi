'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const envPath = path.join(root, '.env');
const examplePath = path.join(root, '.env.example');

if (!fs.existsSync(envPath)) {
  fs.copyFileSync(examplePath, envPath);
  console.log('Created backend/.env from .env.example');
}
let text = fs.readFileSync(envPath, 'utf8');
let filled = 0;
text = text.replace(/^(JWT_(?:ACCESS|REFRESH)_SECRET)=(__generated__)?\s*$/gm, (line, key, placeholder) => {
  if (!placeholder && line.split('=')[1]) return line;
  filled += 1;
  return `${key}=${crypto.randomBytes(48).toString('hex')}`;
});
fs.writeFileSync(envPath, text);
['avatars', 'verification', 'proof'].forEach((d) => fs.mkdirSync(path.join(root, 'uploads', d), { recursive: true }));
console.log(filled ? `Generated ${filled} random JWT secret(s).` : 'JWT secrets already set.');
console.log('\nNow paste your MongoDB URI into backend/.env (MONGODB_URI=...), then run:\n  npm run seed && npm run dev\n');
