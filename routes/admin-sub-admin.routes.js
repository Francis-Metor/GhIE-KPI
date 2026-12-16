const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const { requireSuperAdmin } = require('../middleware/auth');
const adminService = require('../services/admin.service');

router.use(requireSuperAdmin);

router.get('/', asyncHandler(async (req, res) => {
  res.json({ subAdmins: await adminService.listSubAdmins() });
}));

router.post('/', asyncHandler(async (req, res) => {
  const user = await adminService.createSubAdmin(req.body || {}, req.user);
  res.status(201).json({
    subAdmin: {
      id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      assignedSchool: String(user.assignedSchool),
    },
  });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const user = await adminService.updateSubAdmin(req.params.id, req.body || {}, req.user);
  res.json({
    subAdmin: {
      id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      assignedSchool: String(user.assignedSchool),
    },
  });
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await adminService.deleteSubAdmin(req.params.id, req.user);
  res.json({ ok: true });
}));

module.exports = router;
