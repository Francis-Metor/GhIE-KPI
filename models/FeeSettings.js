const mongoose = require('mongoose');

const feeSettingsSchema = new mongoose.Schema(
  {
    school: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Institution',
      required: true,
      unique: true,
    },
    maleFee: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
    femaleFee: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },
    updatedAt: { type: Date, default: Date.now },
  },
  { collection: 'feeSettings' }
);

module.exports = mongoose.models.FeeSettings || mongoose.model('FeeSettings', feeSettingsSchema);
