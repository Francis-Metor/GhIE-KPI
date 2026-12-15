const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('../../lib/db/connect');
const emailService = require('../../lib/email');
const { Member } = require('../../models');
const { hashVerificationToken } = require('../../lib/verification-token');
const verificationService = require('../../services/email-verification.service');

test('expired verification links are replaced and a new raw token is emailed', async (t) => {
  t.mock.method(db, 'connectDB', async () => {});
  t.mock.method(crypto, 'randomBytes', () => Buffer.alloc(32, 0xcd));
  const update = t.mock.method(Member, 'updateOne', async () => ({ modifiedCount: 1 }));
  const send = t.mock.method(emailService, 'sendVerificationEmail', async () => ({ messageId: 'message-1' }));
  const startedAt = Date.now();

  const result = await verificationService.resendVerificationEmail(' Member@Example.com ');

  const completedAt = Date.now();
  const [filter, changes] = update.mock.calls[0].arguments;
  const rawToken = Buffer.alloc(32, 0xcd).toString('hex');
  assert.equal(result.ok, true);
  assert.equal(filter.email, 'member@example.com');
  assert.deepEqual(filter.isVerified, { $ne: true });
  assert.ok(filter.$or[0].verificationTokenExpires.$lte instanceof Date);
  assert.equal(filter.$or[1].verificationTokenExpires, null);
  assert.equal(changes.$set.isVerified, false);
  assert.equal(changes.$set.verificationToken, hashVerificationToken(rawToken));
  assert.ok(changes.$set.verificationTokenExpires.getTime() >= startedAt + 24 * 60 * 60 * 1000);
  assert.ok(changes.$set.verificationTokenExpires.getTime() <= completedAt + 24 * 60 * 60 * 1000);
  assert.deepEqual(send.mock.calls[0].arguments, ['member@example.com', rawToken]);
});

test('resend does not rotate a still-valid link or send another email', async (t) => {
  t.mock.method(db, 'connectDB', async () => {});
  const update = t.mock.method(Member, 'updateOne', async () => ({ modifiedCount: 0 }));
  const send = t.mock.method(emailService, 'sendVerificationEmail', async () => {});

  const result = await verificationService.resendVerificationEmail('member@example.com');

  assert.equal(result.ok, true);
  assert.equal(update.mock.callCount(), 1);
  assert.equal(send.mock.callCount(), 0);
});
