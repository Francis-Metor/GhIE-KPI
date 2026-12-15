const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const script = fs.readFileSync(
  path.join(__dirname, '../../public/js/verify-email.js'),
  'utf8'
);

function createPage(search, api) {
  const elements = new Map();
  const document = {
    getElementById(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          hidden: false,
          disabled: false,
          className: '',
          textContent: '',
          listeners: {},
          addEventListener(event, handler) {
            this.listeners[event] = handler;
          },
        });
      }
      return elements.get(id);
    },
  };
  vm.runInNewContext(script, {
    URLSearchParams,
    document,
    location: { search },
    api,
  });
  return elements;
}

test('verification page waits for a deliberate click before consuming the link', async () => {
  const calls = [];
  const elements = createPage('?email=member%40example.com&token=raw-token', async (url, options) => {
    calls.push({ url, options });
    return { message: 'Email verified.' };
  });

  assert.equal(calls.length, 0);
  const button = elements.get('verifyEmailButton');
  await button.listeners.click();

  assert.equal(calls.length, 1);
  const request = new URL(calls[0].url, 'https://clubpoint.test');
  assert.equal(request.pathname, '/api/verify-email');
  assert.equal(request.searchParams.get('email'), 'member@example.com');
  assert.equal(request.searchParams.get('token'), 'raw-token');
  assert.equal(elements.get('verificationMessage').textContent, 'Email verified.');
  assert.equal(elements.get('verificationLinks').hidden, false);
  assert.equal(button.hidden, true);
});

test('verification page offers a resend after verification fails', async () => {
  const calls = [];
  const elements = createPage('?email=member%40example.com&token=expired', async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) {
      const error = new Error('The verification link is invalid or has expired.');
      throw error;
    }
    return { message: 'If this address belongs to an unverified member with an expired link, a new verification email will be sent.' };
  });

  await elements.get('verifyEmailButton').listeners.click();
  assert.equal(elements.get('resendVerificationButton').hidden, false);

  await elements.get('resendVerificationButton').listeners.click();
  assert.equal(calls[1].url, '/api/resend-verification');
  assert.equal(calls[1].options.method, 'POST');
  assert.equal(calls[1].options.body.email, 'member@example.com');
  assert.match(elements.get('verificationMessage').textContent, /new verification email/i);
});
