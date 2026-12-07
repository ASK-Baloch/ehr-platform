import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  dataEncryptionKey: required('DATA_ENCRYPTION_KEY'),
  appUrl: process.env.APP_URL ?? 'http://localhost:5173',
  smtpUrl: process.env.SMTP_URL ?? '',
  mailFrom: process.env.MAIL_FROM ?? 'no-reply@ehr.local',
  // Security policy (spec F-004, F-005, F-008, N-006)
  bcryptCost: 12,
  idleTimeoutMinutes: 15,
  sessionHours: 12,
  rememberMeDays: 7,
  maxFailedLogins: 3,
  lockoutMinutes: 30,
  resetTokenMinutes: 60,
  mfaTokenMinutes: 5,
};

export const isTest = config.env === 'test';
export const isProd = config.env === 'production';
