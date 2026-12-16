const mongoose = require('mongoose');

const feeSnapshotSchema = new mongoose.Schema(
  {
    maleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    femaleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    school: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution' },
    currency: { type: String, enum: ['GHS'], required: true },
    isEnabled: { type: Boolean, required: true },
    updatedAt: { type: Date },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const registrationPaymentSchema = new mongoose.Schema(
  {
    application: { type: mongoose.Schema.Types.ObjectId, ref: 'RegistrationApplication', required: true, index: true },
    reference: { type: String, required: true, unique: true },
    applicantEmail: { type: String, required: true, trim: true, lowercase: true },
    gender: { type: String, enum: ['male', 'female'], required: true },
    amount: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    currency: { type: String, enum: ['GHS'], default: 'GHS', required: true },
    feeSnapshot: { type: feeSnapshotSchema, required: true },
    status: {
      type: String,
      enum: ['pending', 'success', 'failed', 'abandoned', 'reversed', 'successful'],
      default: 'pending',
      required: true,
    },
    authorizationUrl: String,
    accessCode: String,
    paystackTransactionId: String,
    providerTransactionId: String,
    paidAt: Date,
    verifiedAt: Date,
    failedAt: Date,
    abandonedAt: Date,
    reversedAt: Date,
  },
  { timestamps: true, collection: 'registrationPayments' }
);

registrationPaymentSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.models.RegistrationPayment ||
  mongoose.model('RegistrationPayment', registrationPaymentSchema);
