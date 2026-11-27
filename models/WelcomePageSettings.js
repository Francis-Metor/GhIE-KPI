const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const socialLinksSchema = new mongoose.Schema({
  facebook: { type: String, trim: true, maxlength: 2048, default: '' },
  instagram: { type: String, trim: true, maxlength: 2048, default: '' },
  linkedin: { type: String, trim: true, maxlength: 2048, default: '' },
  youtube: { type: String, trim: true, maxlength: 2048, default: '' },
  website: { type: String, trim: true, maxlength: 2048, default: '' },
}, { _id: false });

const affiliationSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true, maxlength: 100 },
  url: { type: String, required: true, trim: true, maxlength: 2048 },
}, { _id: false });

const pageContentSchema = new mongoose.Schema({
  branding: {
    chapterName: { type: String, trim: true, maxlength: 100, default: 'GhIE-UMaT' },
    logoUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  },
  hero: {
    heading: { type: String, trim: true, maxlength: 140, default: 'Welcome to GhIE-UMaT' },
    subtitle: { type: String, trim: true, maxlength: 240, default: 'Advancing Engineering Excellence, Innovation and Professional Development.' },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    backgroundImageUrl: { type: String, trim: true, maxlength: 2048, default: '' },
    backgroundImageAlt: { type: String, trim: true, maxlength: 200, default: '' },
    featuredImageUrl: { type: String, trim: true, maxlength: 2048, default: '' },
    featuredImageAlt: { type: String, trim: true, maxlength: 200, default: '' },
    primaryButtonText: { type: String, trim: true, maxlength: 60, default: '' },
    primaryButtonUrl: { type: String, trim: true, maxlength: 2048, default: '' },
    secondaryButtonText: { type: String, trim: true, maxlength: 60, default: '' },
    secondaryButtonUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  },
  about: {
    ghie: { type: String, trim: true, maxlength: 3000, default: '' },
    chapter: { type: String, trim: true, maxlength: 3000, default: '' },
    institutionalInformation: { type: String, trim: true, maxlength: 3000, default: '' },
    mission: { type: String, trim: true, maxlength: 2000, default: '' },
    vision: { type: String, trim: true, maxlength: 2000, default: '' },
    objectives: { type: [String], default: [] },
    affiliations: { type: [affiliationSchema], default: [] },
  },
  contact: {
    email: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    location: { type: String, trim: true, maxlength: 240, default: '' },
  },
  socialLinks: { type: socialLinksSchema, default: () => ({}) },
}, { _id: false });

const welcomePageSettingsSchema = new mongoose.Schema({
  _id: { type: String, default: 'ghie-umat' },
  draft: { type: pageContentSchema, default: () => ({}) },
  published: { type: pageContentSchema, default: () => ({}) },
  publicationStatus: { type: String, enum: ['draft', 'published', 'unpublished'], default: 'draft' },
  hasUnpublishedChanges: { type: Boolean, default: false },
  publishedAt: Date,
  updatedBy: { type: ObjectId, ref: 'User' },
  publishedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true, collection: 'welcomePageSettings' });

module.exports = mongoose.models.WelcomePageSettings ||
  mongoose.model('WelcomePageSettings', welcomePageSettingsSchema);
