const mongoose = require('mongoose');

const registrationFeeSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'registration-fees' },
    maleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    femaleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    currency: { type: String, enum: ['GHS'], default: 'GHS', required: true },
    isEnabled: { type: Boolean, default: true, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'registrationFeeSettings' }
);

module.exports = mongoose.models.RegistrationFeeSettings ||
  mongoose.model('RegistrationFeeSettings', registrationFeeSettingsSchema);
