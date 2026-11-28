const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const memberDocumentService = require('../services/member-document.service');

router.post('/upload-signature', asyncHandler(async (req, res) => {
  res.json(memberDocumentService.getUploadSignature(req.body?.kind));
}));

router.get('/certificate-template', asyncHandler(async (_req, res) => {
  res.json(await memberDocumentService.getCertificateTemplateSettings());
}));

router.post('/ecards/import', asyncHandler(async (req, res) => {
  res.json(await memberDocumentService.importEcards(req.body?.publicId, req.user));
}));

router.put('/certificate-template', asyncHandler(async (req, res) => {
  res.json(await memberDocumentService.saveCertificateTemplate(req.body || {}, req.user));
}));

module.exports = router;
