const mongoose = require('mongoose');

const memberDocumentSchema = new mongoose.Schema(
  {
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
    kind: { type: String, enum: ['ecard'], required: true },
    cloudinaryPublicId: { type: String, required: true, trim: true },
    format: { type: String, enum: ['pdf', 'png', 'jpg'], required: true },
    originalName: { type: String, required: true, trim: true, maxlength: 200 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'memberDocuments' }
);

memberDocumentSchema.index({ member: 1, kind: 1 }, { unique: true });

module.exports = mongoose.models.MemberDocument || mongoose.model('MemberDocument', memberDocumentSchema);
