const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const registrationPaymentService = require('../services/registration-payment.service');

router.post('/initialize', asyncHandler(async (req, res) => {
  const payment = await registrationPaymentService.initializePaymentForApplication(
    req.body?.registrationId || req.body?.applicationId,
    req
  );
  res.status(201).json({ ok: true, payment });
}));

router.get('/verify/:reference', asyncHandler(async (req, res) => {
  res.json(await registrationPaymentService.verifyPayment(req.params.reference));
}));

module.exports = router;
