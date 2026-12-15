const crypto = require('crypto');
const db = require('../lib/db/connect');
const { HttpError } = require('../lib/http');
const { Member } = require('../models');
const { hashVerificationToken } = require('../lib/verification-token');
const emailService = require('../lib/email');

const INVALID_LINK_MESSAGE = 'The verification link is invalid or has expired.';
const RESEND_MESSAGE = 'If this address belongs to an unverified member with an expired link, a new verification email will be sent.';

async function verifyEmail(email, token) {
  if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
      typeof token !== 'string' || !/^[a-f\d]{64}$/i.test(token)) {
    throw new HttpError(400, INVALID_LINK_MESSAGE);
  }

  await db.connectDB();
  const result = await Member.updateOne(
    {
      email: email.trim().toLowerCase(),
      verificationToken: hashVerificationToken(token),
      verificationTokenExpires: { $gt: new Date() },
    },
    {
      $set: { isVerified: true },
      $unset: { verificationToken: 1, verificationTokenExpires: 1 },
    }
  );
  if (!result.modifiedCount) throw new HttpError(400, INVALID_LINK_MESSAGE);

  return { ok: true, message: 'Email verified.' };
}

async function resendVerificationEmail(email) {
  if (typeof email !== 'string' || !email.trim() || email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new HttpError(400, 'Enter a valid email address.');
  }

  const cleanEmail = email.trim().toLowerCase();
  const now = new Date();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashVerificationToken(rawToken);
  await db.connectDB();
  const result = await Member.updateOne(
    {
      email: cleanEmail,
      isVerified: { $ne: true },
      $or: [
        { verificationTokenExpires: { $lte: now } },
        { verificationTokenExpires: null },
      ],
    },
    {
      $set: {
        isVerified: false,
        verificationToken: tokenHash,
        verificationTokenExpires: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      },
    }
  );
  if (!result.modifiedCount) return { ok: true, message: RESEND_MESSAGE };

  try {
    await emailService.sendVerificationEmail(cleanEmail, rawToken);
  } catch (error) {
    await Member.updateOne(
      { email: cleanEmail, verificationToken: tokenHash },
      { $unset: { verificationToken: 1, verificationTokenExpires: 1 } }
    );
    throw error;
  }

  return { ok: true, message: RESEND_MESSAGE };
}

module.exports = { verifyEmail, resendVerificationEmail };
