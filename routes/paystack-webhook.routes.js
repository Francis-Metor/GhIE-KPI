const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const registrationPaymentService = require('../services/registration-payment.service');

router.post('/', asyncHandler(async (req, res) => {
  const result = await registrationPaymentService.processWebhook(
    req.body,
    req.get('paystack-signature')
  );
  res.json(result);
}));

module.exports = router;
