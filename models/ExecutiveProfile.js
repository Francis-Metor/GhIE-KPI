const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const socialLinksSchema = new mongoose.Schema({
  linkedin: { type: String, trim: true, maxlength: 2048, default: '' },
  website: { type: String, trim: true, maxlength: 2048, default: '' },
}, { _id: false });

const executiveProfileSchema = new mongoose.Schema({
  fullName: { type: String, required: true, trim: true, maxlength: 120 },
  position: { type: String, required: true, trim: true, maxlength: 120 },
  identityKey: { type: String, required: true, unique: true, select: false },
  biography: { type: String, trim: true, maxlength: 2000, default: '' },
  background: { type: String, trim: true, maxlength: 2000, default: '' },
  achievements: { type: [String], default: [] },
  responsibilities: { type: [String], default: [] },
  photographUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  photographAlt: { type: String, trim: true, maxlength: 200, default: '' },
  portfolioUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  socialLinks: { type: socialLinksSchema, default: () => ({}) },
  displayOrder: { type: Number, min: 0, max: 10000, default: 0 },
  isActive: { type: Boolean, default: true },
  isPublished: { type: Boolean, default: false },
  updatedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true, collection: 'executiveProfiles' });

executiveProfileSchema.index({ isActive: 1, isPublished: 1, displayOrder: 1, fullName: 1 });

module.exports = mongoose.models.ExecutiveProfile ||
  mongoose.model('ExecutiveProfile', executiveProfileSchema);
