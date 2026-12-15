process.env.APP_URL = 'https://clubpoint.test';
process.env.BREVO_API_KEY = 'test-brevo-api-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TransactionalEmailsApi,
  TransactionalEmailsApiApiKeys,
} = require('@getbrevo/brevo');
const { sendTestEmail, sendVerificationEmail } = require('../../lib/email');

test('verification email sends an HTML link with URL-encoded raw token and email', async (t) => {
  let sentMessage;
  let apiKey;
  const result = { messageId: 'message-1' };
  t.mock.method(TransactionalEmailsApi.prototype, 'setApiKey', function (key, value) {
    assert.equal(key, TransactionalEmailsApiApiKeys.apiKey);
    apiKey = value;
  });
  t.mock.method(TransactionalEmailsApi.prototype, 'sendTransacEmail', async function (message) {
    sentMessage = message;
    return result;
  });

  const rawToken = 'raw+token&value';
  const email = 'member+test@example.com';
  assert.equal(await sendVerificationEmail(email, rawToken), result);
  assert.equal(apiKey, 'test-brevo-api-key');
  assert.deepEqual(sentMessage.sender, { email: 'francismetor137@gmail.com' });
  assert.deepEqual(sentMessage.to, [{ email }]);
  assert.equal(sentMessage.subject, 'Verify your email address');

  const escapedHref = /href="([^"]+)"/.exec(sentMessage.htmlContent)?.[1];
  assert.ok(escapedHref);
  const link = new URL(escapedHref.replace(/&amp;/g, '&'));
  assert.equal(link.origin, 'https://clubpoint.test');
  assert.equal(link.pathname, '/member/verify-email.html');
  assert.equal(link.searchParams.get('token'), rawToken);
  assert.equal(link.searchParams.get('email'), email);
});

test('test email sends a labeled message without a verification link', async (t) => {
  let sentMessage;
  t.mock.method(TransactionalEmailsApi.prototype, 'setApiKey', () => {});
  t.mock.method(TransactionalEmailsApi.prototype, 'sendTransacEmail', async (message) => {
    sentMessage = message;
    return { messageId: 'test-message-1' };
  });

  await sendTestEmail(' recipient@example.com ');

  assert.deepEqual(sentMessage.sender, { email: 'francismetor137@gmail.com' });
  assert.deepEqual(sentMessage.to, [{ email: 'recipient@example.com' }]);
  assert.equal(sentMessage.subject, 'ClubPoint email delivery test');
  assert.match(sentMessage.htmlContent, /test email/i);
  assert.doesNotMatch(sentMessage.htmlContent, /verify-email/);
});

test('verification email requires a Brevo API key', async () => {
  const apiKey = process.env.BREVO_API_KEY;
  delete process.env.BREVO_API_KEY;
  try {
    await assert.rejects(
      sendVerificationEmail('member@example.com', 'token'),
      /BREVO_API_KEY must be configured/
    );
  } finally {
    process.env.BREVO_API_KEY = apiKey;
  }
});
