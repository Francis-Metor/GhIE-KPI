const mongoose = require('mongoose');

const indexImageSchema = new mongoose.Schema({
  url: { type: String, required: true, trim: true, maxlength: 2048 },
  label: { type: String, trim: true, maxlength: 160, default: '' },
  uploadedAt: { type: Date, default: Date.now },
  order: { type: Number, min: 0, max: 100000, default: 0 },
}, { collection: 'indexImages' });

indexImageSchema.index({ order: 1, uploadedAt: 1 });

module.exports = mongoose.models.IndexImage ||
  mongoose.model('IndexImage', indexImageSchema);
