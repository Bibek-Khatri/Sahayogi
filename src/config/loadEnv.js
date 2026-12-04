'use strict';
const path = require('path');
const { z } = require('zod');

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(5000),
  MONGODB_URI: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(16, 'must be at least 16 characters (run: npm run setup)'),
  JWT_REFRESH_SECRET: z.string().min(16, 'must be at least 16 characters (run: npm run setup)'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL: z.string().default('30d'),
  OTP_DEV_MODE: bool,
  OTP_TTL_MINUTES: z.coerce.number().min(1).max(60).default(5),
  SMS_PROVIDER: z.enum(['console', 'sparrow']).default('console'),
  SPARROW_TOKEN: z.string().default(''),
  SPARROW_FROM: z.string().default('Sahayogi'),
  UPLOAD_DIR: z.string().default('uploads'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(50).default(5),
  CORS_ORIGIN: z.string().default('*'),
  DEFAULT_COMMISSION_RATE: z.coerce.number().min(0.1).max(0.15).default(0.1),
  DEFAULT_PROPOSAL_LIMIT: z.coerce.number().int().min(1).max(50).default(10),
  DEFAULT_TASK_EXPIRY_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  ADMIN_PHONE: z.string().default('+9779800000000'),
  ADMIN_PASSWORD: z.string().min(8).default('Admin@12345'),
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  EMAIL_PROVIDER: z.enum(['none', 'brevo', 'resend']).default('none'),
  EMAIL_API_KEY: z.string().default(''),
  EMAIL_FROM: z.string().default(''),
  EMAIL_FROM_NAME: z.string().default('Sahayogi'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
}).superRefine((v, ctx) => {
  if (v.EMAIL_PROVIDER !== 'none' && (!v.EMAIL_API_KEY || !v.EMAIL_FROM)) {
    ctx.addIssue({ code: 'custom', path: ['EMAIL_API_KEY'], message: 'EMAIL_API_KEY and EMAIL_FROM are required when EMAIL_PROVIDER is brevo or resend' });
  }
});

function loadEnvInternal(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => ` - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  env.uploadRoot = path.isAbsolute(env.UPLOAD_DIR) ? env.UPLOAD_DIR : path.resolve(__dirname, '../..', env.UPLOAD_DIR);
  return Object.freeze(env);
}

module.exports = { loadEnv: loadEnvInternal };
