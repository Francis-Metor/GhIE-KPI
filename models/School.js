const mongoose = require('mongoose');

const schoolSchema = new mongoose.Schema({
  name: { type: String, required: [true, 'School name is required.'], trim: true, unique: true },
  active: { type: Boolean, default: true },
  createdAt: { type: Date, default: Date.now },
}, { collection: 'schools' });

module.exports = mongoose.models.School || mongoose.model('School', schoolSchema);
