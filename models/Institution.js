const mongoose = require('mongoose');

const institutionSchema = new mongoose.Schema({
  name: { type: String, required: [true, 'Institution name is required.'], trim: true, unique: true },
  active: { type: Boolean, default: true },
  payoutMethod: { type: String, enum: ['bank', 'mobile_money'] },
  bankCode: String,
  accountNumber: String,
  accountName: String,
  paystackSubaccountCode: String,
  paystackTransferRecipientCode: String,
  payoutVerifiedAt: Date,
  createdAt: { type: Date, default: Date.now },
}, { collection: 'institutions' });

module.exports = mongoose.models.Institution || mongoose.model('Institution', institutionSchema);
