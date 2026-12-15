const router = require('express').Router();
const { asyncHandler } = require('../lib/http');
const indexImageService = require('../services/index-image.service');
const welcomePageService = require('../services/welcome-page.service');

router.get('/', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.getPublicSettings());
}));

router.get('/executives', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.listPublicExecutives());
}));

router.get('/events', asyncHandler(async (_req, res) => {
  res.json(await welcomePageService.listPublicEvents());
}));

router.get('/index-images', asyncHandler(async (_req, res) => {
  res.json({ images: await indexImageService.listPublicIndexImages() });
}));

router.get('/events/:id', asyncHandler(async (req, res) => {
  res.json(await welcomePageService.getPublicEvent(req.params.id));
}));

module.exports = router;
