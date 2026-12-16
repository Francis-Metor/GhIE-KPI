const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const feeSettingsService = require('../services/fee-settings.service');
const registrationPaymentService = require('../services/registration-payment.service');
const schoolService = require('../services/school.service');

router.get('/schools', asyncHandler(async (_req, res) => {
  res.json({ schools: await schoolService.listSchools() });
}));

router.get('/fees', asyncHandler(async (req, res) => {
  res.json(await feeSettingsService.getPublicSchoolFeeSettings(req.query.school));
}));

router.post('/pending', asyncHandler(async (req, res) => {
  const registration = await registrationPaymentService.createPendingRegistration(req.body || {});
  res.status(201).json({ ok: true, ...registration });
}));

router.post('/', asyncHandler(async (req, res) => {
  const payment = await registrationPaymentService.initializePayment(req.body || {}, req);
  res.status(201).json({ ok: true, payment });
}));

router.post('/verify', asyncHandler(async (req, res) => {
  res.json(await registrationPaymentService.verifyPayment(req.body?.reference));
}));

router.post('/retry', asyncHandler(async (req, res) => {
  const payment = await registrationPaymentService.retryPayment(req.body?.reference, req);
  res.json({ ok: true, payment });
}));

module.exports = router;
