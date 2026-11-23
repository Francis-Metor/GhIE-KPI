const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const memberRegistrationService = require('../services/member-registration.service');

router.post('/', asyncHandler(async (req, res) => {
  const member = await memberRegistrationService.registerMember(req.body || {});
  res.status(201).json({ ok: true, member });
}));

module.exports = router;
