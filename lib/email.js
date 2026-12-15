const nodemailer = require('nodemailer');
const {
  APP_URL,
  FRONTEND_URL,
  isProduction,
  SMTP_HOST,
  SMTP_PORT,
  SMTP_SECURE,
  SMTP_USER,
  SMTP_PASS,
  SMTP_FROM,
} = require('./config/env');

function verificationLink(email, rawToken) {
  const baseUrl = APP_URL || FRONTEND_URL;
  if (!baseUrl) throw new Error('APP_URL or FRONTEND_URL must be configured to send verification emails.');

  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error('APP_URL or FRONTEND_URL must be a valid URL.');
  }
  if (!['http:', 'https:'].includes(base.protocol) || (isProduction && base.protocol !== 'https:')) {
    throw new Error('Verification email links must use HTTPS in production and HTTP or HTTPS otherwise.');
  }

  const link = new URL('/api/verify-email', base);
  link.searchParams.set('token', rawToken);
  link.searchParams.set('email', email);
  return link.toString();
}

function htmlEscape(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function smtpSecure() {
  if (!SMTP_SECURE) return SMTP_PORT === 465;
  if (SMTP_SECURE.toLowerCase() === 'true') return true;
  if (SMTP_SECURE.toLowerCase() === 'false') return false;
  throw new Error('SMTP_SECURE must be set to true or false.');
}

async function sendVerificationEmail(email, rawToken) {
  if (typeof email !== 'string' || !email.trim()) throw new TypeError('A recipient email is required.');
  if (typeof rawToken !== 'string' || !rawToken) throw new TypeError('A raw verification token is required.');
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    throw new Error('SMTP_HOST, SMTP_USER, and SMTP_PASS must be configured to send verification emails.');
  }
  if (!Number.isInteger(SMTP_PORT) || SMTP_PORT < 1 || SMTP_PORT > 65535) {
    throw new Error('SMTP_PORT must be an integer between 1 and 65535.');
  }

  const link = htmlEscape(verificationLink(email.trim(), rawToken));
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: smtpSecure(),
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });

  return transporter.sendMail({
    from: SMTP_FROM || SMTP_USER,
    to: email.trim(),
    subject: 'Verify your email address',
    html: `<p>Thanks for registering. Verify your email address by clicking the link below:</p>
      <p><a href="${link}">Verify email address</a></p>`,
  });
}

module.exports = { sendVerificationEmail };
