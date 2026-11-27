const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const sampleImageSchema = new mongoose.Schema({
  url: { type: String, required: true, trim: true, maxlength: 2048 },
  alt: { type: String, trim: true, maxlength: 200, default: '' },
}, { _id: false });

const eventGallerySchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 160 },
  description: { type: String, trim: true, maxlength: 3000, default: '' },
  eventDate: Date,
  location: { type: String, trim: true, maxlength: 240, default: '' },
  category: { type: String, trim: true, maxlength: 80, default: '' },
  coverImageUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  coverImageAlt: { type: String, trim: true, maxlength: 200, default: '' },
  sampleImages: { type: [sampleImageSchema], default: [] },
  googleDriveUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  registrationUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  informationUrl: { type: String, trim: true, maxlength: 2048, default: '' },
  displayOrder: { type: Number, min: 0, max: 10000, default: 0 },
  isPublished: { type: Boolean, default: false },
  updatedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true, collection: 'eventGalleries' });

eventGallerySchema.index({ isPublished: 1, displayOrder: 1, eventDate: -1 });

module.exports = mongoose.models.EventGallery ||
  mongoose.model('EventGallery', eventGallerySchema);
