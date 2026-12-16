const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const { requireRole, requireSubAdminScope } = require('../middleware/auth');
const reportService = require('../services/admin-report.service');

router.use(requireRole('admin'));
router.use(requireSubAdminScope);
router.get('/attendance', asyncHandler(async (req, res) => res.json(await reportService.attendance(req.query, req.scopedSchool))));
router.get('/scoring', asyncHandler(async (req, res) => res.json(await reportService.scoring(req.query, req.scopedSchool))));
router.get('/imports', asyncHandler(async (req, res) => res.json({ rows: await reportService.imports() })));
router.get('/audit', asyncHandler(async (req, res) => res.json({ rows: await reportService.audit(req.query) })));
router.get('/export', asyncHandler(async (req, res) => {
  const type = String(req.query.type || '');
  const report = type === 'attendance' ? await reportService.attendance(req.query, req.scopedSchool)
    : type === 'scoring' ? await reportService.scoring(req.query, req.scopedSchool)
      : type === 'imports' ? await reportService.imports() : await reportService.audit(req.query);
  if (!['attendance', 'scoring', 'imports', 'audit'].includes(type)) return res.status(400).json({ error: 'Invalid report type.' });
  res.type('text/csv').attachment(`clubpoint-${type}-report.csv`).send(reportService.csv(type, report));
}));

module.exports = router;
