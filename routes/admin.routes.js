const router = require('express').Router();
const { asyncHandler, HttpError } = require('../lib/http');
const {
  requireRole,
  requireSuperAdmin,
  requireSubAdminScope,
} = require('../middleware/auth');
const adminService = require('../services/admin.service');
const memberAdminService = require('../services/member-admin.service');
const registrationFeeService = require('../services/registration-fee.service');
const feeSettingsService = require('../services/fee-settings.service');
const registrationPaymentAdminService = require('../services/registration-payment-admin.service');
const registrationPaymentService = require('../services/registration-payment.service');
const memberExportService = require('../services/member-export.service');
const schoolService = require('../services/school.service');
const institutionPayoutService = require('../services/institution-payout.service');

router.use(requireRole('admin'));
router.use('/sub-admins', require('./admin-sub-admin.routes'));
router.use('/welcome-page', require('./admin-welcome-page.routes'));
router.use('/member-documents', require('./admin-member-documents.routes'));

router.get('/registration-fees', asyncHandler(async (req, res) => {
  res.json(await registrationFeeService.getAdminSettings());
}));

router.put('/registration-fees', asyncHandler(async (req, res) => {
  res.json(await registrationFeeService.updateSettings(req.body || {}, req.user));
}));

function requiredFeeSettingsSchool(req) {
  if (!req.scopedSchool) throw new HttpError(400, 'A school query parameter is required.');
  return req.scopedSchool;
}

router.get('/fee-settings', requireSubAdminScope, asyncHandler(async (req, res) => {
  res.json(await feeSettingsService.getSchoolFeeSettings(requiredFeeSettingsSchool(req)));
}));

router.put('/fee-settings', requireSubAdminScope, asyncHandler(async (req, res) => {
  res.json(await feeSettingsService.updateSchoolFeeSettings(
    requiredFeeSettingsSchool(req),
    req.body || {}
  ));
}));

router.get('/registration-payments', asyncHandler(async (req, res) => {
  res.json(await registrationPaymentAdminService.listRegistrationPayments(req.query));
}));

router.post('/registration-payments/:reference/retry-payout', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json(await registrationPaymentService.retryInstitutionPayout(req.params.reference));
}));

router.get('/schools', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json({ schools: await schoolService.listSchools(req.query.includeInactive) });
}));

router.post('/schools', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.status(201).json({ school: await schoolService.createSchool(req.body || {}) });
}));

router.patch('/schools/:id', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json({ school: await schoolService.updateSchool(req.params.id, req.body || {}) });
}));

router.delete('/schools/:id', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json({ school: await schoolService.deactivateSchool(req.params.id) });
}));

router.get('/institutions/:id/resolve-account', asyncHandler(async (req, res) => {
  res.json(await institutionPayoutService.resolveAccount(req.params.id, req.query));
}));

router.get('/payout-banks', asyncHandler(async (req, res) => {
  res.json(await institutionPayoutService.listPayoutBanks(req.query.type));
}));

router.put('/institutions/:id/payout', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json({
    institution: await institutionPayoutService.savePayoutSettings(req.params.id, req.body || {}),
  });
}));

router.get('/members', requireSubAdminScope, asyncHandler(async (req, res) => {
  res.json(await memberAdminService.listMembers(
    req.query,
    req.scopedSchool,
    (req.user.adminRole || 'super') === 'sub'
  ));
}));

router.get('/export-members', requireSubAdminScope, asyncHandler(async (req, res) => {
  const csv = await memberExportService.exportMembers(req.query, req.scopedSchool);
  res.type('text/csv').attachment('clubpoint-members.csv').send(csv);
}));

router.patch('/members/:id', requireSubAdminScope, asyncHandler(async (req, res) => {
  res.json({
    member: await memberAdminService.updateMember(
      req.params.id,
      req.body || {},
      req.user,
      (req.user.adminRole || 'super') === 'sub' ? req.scopedSchool : undefined
    ),
  });
}));

router.get('/admins', requireSuperAdmin, asyncHandler(async (req, res) => {
  res.json({ admins: await adminService.listAdmins(), currentUserId: String(req.user._id) });
}));

router.post('/admins', requireSuperAdmin, asyncHandler(async (req, res) => {
  const user = await adminService.createAdmin(req.body || {}, req.user);
  res.status(201).json({ id: user.id, email: user.email });
}));

router.patch('/admins/:id/status', requireSuperAdmin, asyncHandler(async (req, res) => {
  await adminService.setAdminStatus(req.params.id, req.body?.status, req.user);
  res.json({ ok: true });
}));

router.put('/admins/:id/reference', requireSuperAdmin, asyncHandler(async (req, res) => {
  await adminService.resetReference(req.params.id, req.body?.reference, req.user);
  res.json({ ok: true });
}));

module.exports = router;
