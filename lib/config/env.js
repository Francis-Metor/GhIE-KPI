require('dotenv').config();

const isProduction = process.env.NODE_ENV === 'production';

module.exports = {
  isProduction,
  PORT: Number(process.env.PORT) || 3000,
  SESSION_SECRET: process.env.SESSION_SECRET || '',
  SESSION_HOURS: Number(process.env.SESSION_HOURS) || 8,
  APP_URL: String(process.env.APP_URL || '').replace(/\/+$/, ''),
  FRONTEND_URL: String(process.env.FRONTEND_URL || process.env.APP_URL || '').replace(/\/+$/, ''),
  SMTP_HOST: String(process.env.SMTP_HOST || 'smtp-relay.brevo.com').trim(),
  SMTP_PORT: Number(process.env.SMTP_PORT || 587),
  SMTP_SECURE: String(process.env.SMTP_SECURE || '').trim(),
  SMTP_USER: String(process.env.SMTP_USER || '').trim(),
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_FROM: String(process.env.SMTP_FROM || process.env.SMTP_USER || '').trim(),
  PAYSTACK_CALLBACK_URL: String(process.env.PAYSTACK_CALLBACK_URL || '').trim(),
  PAYSTACK_PUBLIC_KEY: process.env.PAYSTACK_PUBLIC_KEY || '',
  PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY || '',
  PAYSTACK_WEBHOOK_SECRET: process.env.PAYSTACK_WEBHOOK_SECRET || '',
  PAYSTACK_BASE_URL: String(process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co').replace(/\/+$/, ''),
  PAYSTACK_CURRENCY: process.env.PAYSTACK_CURRENCY || 'GHS',
  // In production the URI must be provided explicitly; in development a local default is used.
  MONGODB_URI: process.env.MONGODB_URI || (isProduction ? '' : 'mongodb://127.0.0.1:27017/clubpoint'),
  MONGODB_DB: process.env.MONGODB_DB || '',
};
