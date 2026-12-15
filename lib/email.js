const {
  TransactionalEmailsApi,
  TransactionalEmailsApiApiKeys,
  SendSmtpEmail,
} = require('@getbrevo/brevo');
const {
  APP_URL,
  FRONTEND_URL,
  isProduction,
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

  const link = new URL('/member/verify-email.html', base);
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

function createEmailApi() {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) throw new Error('BREVO_API_KEY must be configured to send verification emails.');

  const emailApi = new TransactionalEmailsApi();
  emailApi.setApiKey(TransactionalEmailsApiApiKeys.apiKey, apiKey);
  return emailApi;
}

function sendEmail(to, subject, htmlContent) {
  const message = new SendSmtpEmail();
  message.sender = { email: 'francismetor137@gmail.com' };
  message.to = [{ email: to }];
  message.subject = subject;
  message.htmlContent = htmlContent;
  return createEmailApi().sendTransacEmail(message);
}

async function sendVerificationEmail(email, rawToken) {
  if (typeof email !== 'string' || !email.trim()) throw new TypeError('A recipient email is required.');
  if (typeof rawToken !== 'string' || !rawToken) throw new TypeError('A raw verification token is required.');

  const recipient = email.trim();
  const link = htmlEscape(verificationLink(recipient, rawToken));
  return sendEmail(
    recipient,
    'Verify your email address',
    `<p>Thanks for registering. Verify your email address by clicking the link below:</p>
      <p><a href="${link}">Verify email address</a></p>`
  );
}

async function sendTestEmail(email) {
  if (typeof email !== 'string' || !email.trim()) throw new TypeError('A recipient email is required.');

  return sendEmail(
    email.trim(),
    'ClubPoint email delivery test',
    '<p>This is a test email from the ClubPoint Brevo email configuration.</p>'
  );
}

module.exports = { sendVerificationEmail, sendTestEmail };
