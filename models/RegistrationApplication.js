const mongoose = require('mongoose');
const { normalizeMemberId } = require('../lib/validation/normalize');

const registrationDataSchema = new mongoose.Schema(
  {
    memberId: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true },
    gender: { type: String, enum: ['male', 'female'], required: true },
    regionOfBirth: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true },
    phone: { type: String, required: true, trim: true },
    whatsappPhone: { type: String, required: true, trim: true },
    school: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution', required: true },
    yearOfAdmission: { type: Number, required: true, min: 1950, max: 2100 },
    certificationType: { type: String, enum: ['BSC', 'Diploma', 'MPhil'], required: true },
    programmeOfStudy: { type: String, required: true, trim: true },
    department: { type: String, required: true, trim: true },
    profileImageUrl: { type: String, required: true },
    memberType: { type: String, enum: ['executive', 'non-executive'], required: true },
    status: { type: String, enum: ['active', 'inactive'], required: true },
  },
  { _id: false }
);

const feeSnapshotSchema = new mongoose.Schema(
  {
    maleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    femaleFee: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    school: { type: mongoose.Schema.Types.ObjectId, ref: 'Institution' },
    currency: { type: String, enum: ['GHS'], required: true },
    isEnabled: { type: Boolean, required: true },
    updatedAt: Date,
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const registrationApplicationSchema = new mongoose.Schema(
  {
    memberIdNormalized: { type: String, required: true, unique: true },
    emailNormalized: { type: String, required: true },
    registrationData: { type: registrationDataSchema },
    feeSnapshot: { type: feeSnapshotSchema, required: true },
    status: { type: String, enum: ['pending', 'completed'], default: 'pending', required: true },
    amount: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
    currency: { type: String, enum: ['GHS'], default: 'GHS', required: true },
    activePayment: { type: mongoose.Schema.Types.ObjectId, ref: 'RegistrationPayment' },
    member: { type: mongoose.Schema.Types.ObjectId, ref: 'Member' },
    completedAt: Date,
  },
  { timestamps: true, collection: 'registrationApplications' }
);

registrationApplicationSchema.index(
  { emailNormalized: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } }
);

registrationApplicationSchema.pre('validate', function () {
  if (this.registrationData?.memberId) {
    this.memberIdNormalized = normalizeMemberId(this.registrationData.memberId);
  }
  if (this.registrationData?.email) {
    this.emailNormalized = this.registrationData.email.trim().toLowerCase();
  }
});

module.exports = mongoose.models.RegistrationApplication ||
  mongoose.model('RegistrationApplication', registrationApplicationSchema);
