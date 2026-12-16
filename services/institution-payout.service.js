const mongoose = require('mongoose');
const { Institution } = require('../models');
const { HttpError } = require('../lib/http');
const registrationPaymentService = require('./registration-payment.service');

function requiredQueryValue(value, label, maxLength) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, `${label} is required.`);
  }
  const cleaned = value.trim();
  if (cleaned.length > maxLength) throw new HttpError(400, `${label} is too long.`);
  return cleaned;
}

function normalizeGhanaMobileNumber(value) {
  const cleaned = value.replace(/[\s()-]/g, '');
  if (/^\+233\d{9}$/.test(cleaned)) return `0${cleaned.slice(4)}`;
  if (/^233\d{9}$/.test(cleaned)) return `0${cleaned.slice(3)}`;
  if (/^0\d{9}$/.test(cleaned)) return cleaned;
  throw new HttpError(400, 'Enter a valid Ghanaian mobile number, such as 0241234567.');
}

async function resolveAccount(id, query = {}) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Institution not found.');
  const bankCode = requiredQueryValue(query.bankCode, 'Bank code', 32);
  const accountNumber = requiredQueryValue(query.accountNumber, 'Account number', 64);
  const institution = await Institution.exists({ _id: id });
  if (!institution) throw new HttpError(404, 'Institution not found.');

  const accountName = await registrationPaymentService.resolvePaystackAccount(bankCode, accountNumber);
  return { account_name: accountName };
}

async function listPayoutBanks(type) {
  const bankType = type === undefined ? 'ghipss' : type;
  if (typeof bankType !== 'string' || !['ghipss', 'mobile_money'].includes(bankType)) {
    throw new HttpError(400, 'Bank type must be ghipss or mobile_money.');
  }
  const banks = await registrationPaymentService.listPaystackBanks(bankType);
  return { banks };
}

async function savePayoutSettings(id, input = {}) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Institution not found.');
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Provide payout method, bank code, and account number.');
  }
  const allowed = ['payoutMethod', 'bankCode', 'accountNumber'];
  if (Object.keys(input).some((key) => !allowed.includes(key)) ||
      !allowed.every((key) => input[key] !== undefined)) {
    throw new HttpError(400, 'Provide payout method, bank code, and account number only.');
  }
  if (!['bank', 'mobile_money'].includes(input.payoutMethod)) {
    throw new HttpError(400, 'Payout method must be bank or mobile_money.');
  }
  const bankCode = requiredQueryValue(input.bankCode, 'Bank code', 32);
  const accountNumber = requiredQueryValue(input.accountNumber, 'Account number', 64);
  const institution = await Institution.findById(id);
  if (!institution) throw new HttpError(404, 'Institution not found.');

  const bankType = input.payoutMethod === 'bank' ? 'ghipss' : 'mobile_money';
  const banks = await registrationPaymentService.listPaystackBanks(bankType);
  if (!banks.some((bank) => String(bank.code) === bankCode)) {
    throw new HttpError(400, 'Select a bank or mobile money network from the supported list.');
  }
  let accountName;
  let paystackSubaccountCode = institution.paystackSubaccountCode;
  let paystackTransferRecipientCode = institution.paystackTransferRecipientCode;
  let savedAccountNumber = accountNumber;
  if (input.payoutMethod === 'bank') {
    accountName = await registrationPaymentService.resolvePaystackAccount(bankCode, accountNumber);
    const subaccountInput = {
      business_name: institution.name,
      settlement_bank: bankCode,
      account_number: accountNumber,
      percentage_charge: 1.95,
    };
    paystackSubaccountCode = institution.paystackSubaccountCode
      ? await registrationPaymentService.updatePaystackSubaccount(
        institution.paystackSubaccountCode,
        subaccountInput
      )
      : await registrationPaymentService.createPaystackSubaccount(subaccountInput);
  } else {
    savedAccountNumber = normalizeGhanaMobileNumber(accountNumber);
    const recipientInput = {
      type: 'mobile_money',
      name: institution.name,
      account_number: savedAccountNumber,
      bank_code: bankCode,
      currency: 'GHS',
    };
    const sameRecipient = institution.payoutMethod === 'mobile_money' &&
      institution.bankCode === bankCode &&
      institution.accountNumber === savedAccountNumber &&
      institution.paystackTransferRecipientCode;
    paystackTransferRecipientCode = sameRecipient
      ? await registrationPaymentService.updatePaystackTransferRecipient(
        institution.paystackTransferRecipientCode,
        { name: institution.name }
      )
      : await registrationPaymentService.createPaystackTransferRecipient(recipientInput);
  }
  const changes = {
    payoutMethod: input.payoutMethod,
    bankCode,
    accountNumber: savedAccountNumber,
  };
  const unset = {};
  if (input.payoutMethod === 'bank') {
    changes.accountName = accountName;
    changes.paystackSubaccountCode = paystackSubaccountCode;
    changes.payoutVerifiedAt = new Date();
  } else {
    changes.paystackTransferRecipientCode = paystackTransferRecipientCode;
    unset.accountName = 1;
    unset.payoutVerifiedAt = 1;
  }
  const updated = await Institution.findByIdAndUpdate(id, {
    $set: changes,
    ...(Object.keys(unset).length ? { $unset: unset } : {}),
  }, { new: true, runValidators: true });
  if (!updated) throw new HttpError(404, 'Institution not found.');
  return {
    _id: String(updated._id),
    payoutMethod: updated.payoutMethod,
    bankCode: updated.bankCode,
    accountNumber: updated.accountNumber,
    accountName: updated.accountName,
    paystackSubaccountCode: updated.paystackSubaccountCode,
    paystackTransferRecipientCode: updated.paystackTransferRecipientCode,
    payoutVerifiedAt: updated.payoutVerifiedAt,
  };
}

module.exports = {
  resolveAccount,
  listPayoutBanks,
  savePayoutSettings,
  normalizeGhanaMobileNumber,
};
