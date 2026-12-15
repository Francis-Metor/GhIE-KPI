process.env.APP_URL = 'https://clubpoint.test';
process.env.SMTP_HOST = 'smtp-relay.brevo.com';
process.env.SMTP_PORT = '587';
process.env.SMTP_SECURE = 'false';
process.env.SMTP_USER = 'brevo-account@example.test';
process.env.SMTP_PASS = 'brevo-smtp-key';
process.env.SMTP_FROM = 'ClubPoint <no-reply@clubpoint.test>';

const test = require('node:test');
const assert = require('node:assert/strict');
const nodemailer = require('nodemailer');
const { sendVerificationEmail } = require('../../lib/email');

test('verification email sends an HTML link with URL-encoded raw token and email', async (t) => {
  let transportOptions;
  let sentMessage;
  const result = { messageId: 'message-1' };
  t.mock.method(nodemailer, 'createTransport', (options) => {
    transportOptions = options;
    return {
      sendMail: async (message) => {
        sentMessage = message;
        return result;
      },
    };
  });

  const rawToken = 'raw+token&value';
  const email = 'member+test@example.com';
  assert.equal(await sendVerificationEmail(email, rawToken), result);
  assert.deepEqual(transportOptions, {
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    auth: { user: 'brevo-account@example.test', pass: 'brevo-smtp-key' },
  });
  assert.equal(sentMessage.from, 'ClubPoint <no-reply@clubpoint.test>');
  assert.equal(sentMessage.to, email);
  assert.equal(sentMessage.subject, 'Verify your email address');

  const escapedHref = /href="([^"]+)"/.exec(sentMessage.html)?.[1];
  assert.ok(escapedHref);
  const link = new URL(escapedHref.replace(/&amp;/g, '&'));
  assert.equal(link.origin, 'https://clubpoint.test');
  assert.equal(link.pathname, '/api/verify-email');
  assert.equal(link.searchParams.get('token'), rawToken);
  assert.equal(link.searchParams.get('email'), email);
});
