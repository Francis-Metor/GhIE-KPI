const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const { requireRole } = require('../middleware/auth');
const welcomePageService = require('../services/welcome-page.service');

router.use(requireRole('admin'));

router.get('/preview', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.getAdminPreview());
}));

router.get('/settings', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.getAdminSettings());
}));

router.put('/settings', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.saveDraft(req.body || {}, req.user));
}));

router.post('/settings/publish', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.publish(req.user));
}));

router.post('/settings/unpublish', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.unpublish(req.user));
}));

router.get('/executives', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.listAdminExecutives());
}));

router.post('/executives', asyncHandler(async (req, res) => {
  res.status(201).json(await welcomePageService.createExecutive(req.body || {}, req.user));
}));

router.put('/executives/:id', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.updateExecutive(req.params.id, req.body || {}, req.user));
}));

router.delete('/executives/:id', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.deleteExecutive(req.params.id, req.user));
}));

router.get('/events', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.listAdminEvents());
}));

router.post('/events', asyncHandler(async (req, res) => {
  res.status(201).json(await welcomePageService.createEvent(req.body || {}, req.user));
}));

router.put('/events/:id', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.updateEvent(req.params.id, req.body || {}, req.user));
}));

router.delete('/events/:id', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.deleteEvent(req.params.id, req.user));
}));

module.exports = router;
