const { IndexImage } = require('../models');

async function listPublicIndexImages() {
  return IndexImage.find().sort({ order: 1 }).select('url label order').lean();
}

module.exports = { listPublicIndexImages };
