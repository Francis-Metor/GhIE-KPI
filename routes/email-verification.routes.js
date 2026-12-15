const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const db = require('../lib/db/connect');
const throttle = require('../lib/auth/throttle');
const emailVerificationService = require('../services/email-verification.service');

router.get('/verify-email', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.json(await emailVerificationService.verifyEmail(req.query.email, req.query.token));
}));

router.post('/resend-verification', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  await db.connectDB();
  const email = req.body?.email;
  const keys = throttle.keysFor('resend-verification', req.ip, email);
  await throttle.assertAllowed(keys);
  await throttle.recordFailure(keys);
  res.json(await emailVerificationService.resendVerificationEmail(email));
}));

module.exports = router;
