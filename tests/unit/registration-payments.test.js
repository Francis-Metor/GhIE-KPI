process.env.PAYSTACK_SECRET_KEY = 'sk_test_controlled';
process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_controlled_test_secret';
process.env.FRONTEND_URL = 'https://clubpoint.test';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const db = require('../../lib/db/connect');
const transactionUtil = require('../../lib/db/withTransaction');
const emailService = require('../../lib/email');
const emailVerificationService = require('../../services/email-verification.service');
const {
  AuditLog, Member, Institution, RegistrationApplication, RegistrationPayment,
} = require('../../models');
const paymentService = require('../../services/registration-payment.service');
const feeService = require('../../services/registration-fee.service');
const schoolFeeService = require('../../services/fee-settings.service');

function fixture() {
  const member = {
    _id: 'member-1',
    memberId: 'ST-001',
    fullName: 'Ama Mensah',
    school: '507f1f77bcf86cd799439011',
    email: 'ama@example.com',
    gender: 'male',
    status: 'active',
  };
  const registrationData = {
    memberId: member.memberId,
    fullName: member.fullName,
    school: member.school,
    email: member.email,
    gender: member.gender,
    status: 'active',
    toObject() {
      return {
        memberId: this.memberId,
        fullName: this.fullName,
        school: this.school,
        email: this.email,
        gender: this.gender,
        status: this.status,
      };
    },
  };
  const application = {
    _id: 'application-1',
    activePayment: 'payment-1',
    amount: 23000,
    currency: 'GHS',
    status: 'pending',
    registrationData,
    member: null,
  };
  const payment = {
    _id: 'payment-1',
    application: application._id,
    reference: 'cp_controlled_reference',
    applicantEmail: member.email,
    gender: member.gender,
    amount: 23000,
    currency: 'GHS',
    feeSnapshot: { maleFee: 22560, femaleFee: 24000, currency: 'GHS' },
    status: 'pending',
  };
  const transaction = {
    id: 12345,
    reference: payment.reference,
    amount: 23000,
    currency: 'GHS',
    status: 'success',
    customer: { email: payment.applicantEmail },
    metadata: {
      registration_id: application._id,
      registration_payment_id: payment._id,
    },
  };
  return { member, application, payment, transaction };
}

function queryFor(value, populatedValue = value) {
  return {
    session() { return this; },
    populate: async () => populatedValue,
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function mockPaymentWorld(t, data, session = null, emailError = null) {
  const { member, application, payment } = data;
  const emailEvents = [];
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(transactionUtil, 'runInTransaction', async (callback) => {
    const result = await callback(session);
    emailEvents.push('committed');
    return result;
  });
  const sendVerificationEmail = t.mock.method(emailService, 'sendVerificationEmail', async () => {
    emailEvents.push('email-attempt');
    if (emailError) throw emailError;
    emailEvents.push('email-sent');
    return { messageId: 'message-1' };
  });
  const resendVerificationEmail = t.mock.method(emailVerificationService, 'resendVerificationEmail', async () => {
    emailEvents.push('resend-check');
    return { ok: true };
  });
  t.mock.method(RegistrationPayment, 'findOne', async () => payment);
  t.mock.method(RegistrationPayment, 'findById', () => queryFor(payment));
  t.mock.method(RegistrationApplication, 'findById', () => {
    const populated = application.member === member._id
      ? { ...application, member }
      : application;
    return queryFor(application, populated);
  });
  t.mock.method(Member, 'findById', async () => member);
  t.mock.method(global, 'fetch', async () => ({
    ok: true,
    json: async () => ({ status: true, data: data.transaction }),
  }));
  t.mock.method(Member, 'create', async (input) => {
    if (Array.isArray(input)) return input.map((document) => ({ ...document, _id: member._id }));
    return { ...input, _id: member._id };
  });
  t.mock.method(Member, 'findOne', async () => member);
  t.mock.method(RegistrationApplication, 'updateOne', async (filter, update) => {
    if (update.$set?.status === 'completed') {
      application.status = 'completed';
      application.member = update.$set.member;
      application.completedAt = update.$set.completedAt;
      delete application.registrationData;
      return { modifiedCount: 1 };
    }
    if (update.$set?.activePayment === null && application.activePayment === payment._id) {
      application.activePayment = null;
    }
    return { modifiedCount: 1 };
  });
  t.mock.method(RegistrationPayment, 'findOneAndUpdate', async (_filter, update) => {
    Object.assign(payment, update.$set);
    return payment;
  });
  t.mock.method(RegistrationPayment, 'updateOne', async (_filter, update) => {
    Object.assign(payment, update.$set);
    return { modifiedCount: 1 };
  });
  const createAudit = t.mock.method(AuditLog, 'create', async () => []);
  return { createAudit, sendVerificationEmail, resendVerificationEmail, emailEvents };
}

function registrationInput(overrides = {}) {
  return {
    memberId: 'ST-001',
    fullName: 'Ama Mensah',
    gender: 'female',
    regionOfBirth: 'Ashanti',
    email: 'ama@example.com',
    phone: '0240000000',
    whatsappPhone: '0240000000',
    school: '507f1f77bcf86cd799439011',
    yearOfAdmission: '2022',
    certificationType: 'BSC',
    programmeOfStudy: 'Engineering',
    profileImageUrl: 'data:image/jpeg;base64,abc=',
    ...overrides,
  };
}

test('Paystack account resolution calls the Resolve Account Number endpoint', async (t) => {
  let requestUrl;
  let requestOptions;
  t.mock.method(global, 'fetch', async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      ok: true,
      json: async () => ({ status: true, data: { account_name: 'Resolved Account' } }),
    };
  });

  const name = await paymentService.resolvePaystackAccount('057', '0123456789');
  assert.equal(name, 'Resolved Account');
  assert.equal(
    requestUrl,
    'https://api.paystack.co/bank/resolve?account_number=0123456789&bank_code=057'
  );
  assert.equal(requestOptions.method, undefined);
  assert.equal(requestOptions.headers.Authorization, 'Bearer sk_test_controlled');
});

test('Paystack bank listing filters Ghana by the requested payout channel', async (t) => {
  let requestUrl;
  t.mock.method(global, 'fetch', async (url) => {
    requestUrl = url;
    return {
      ok: true,
      json: async () => ({ status: true, data: [{ name: 'MTN', type: 'mobile_money' }] }),
    };
  });

  const banks = await paymentService.listPaystackBanks('mobile_money');
  assert.deepEqual(banks, [{ name: 'MTN', type: 'mobile_money' }]);
  assert.equal(requestUrl, 'https://api.paystack.co/bank?country=ghana&type=mobile_money');
});

test('Paystack subaccount helpers create and update using the requested settlement details', async (t) => {
  const requests = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    requests.push({ url, options });
    return {
      ok: true,
      json: async () => ({ status: true, data: { subaccount_code: 'ACCT_123' } }),
    };
  });
  const details = {
    business_name: 'UMaT (Tarkwa)',
    settlement_bank: '057',
    account_number: '0123456789',
    percentage_charge: 1.95,
  };

  assert.equal(await paymentService.createPaystackSubaccount(details), 'ACCT_123');
  assert.equal(await paymentService.updatePaystackSubaccount('ACCT_123', details), 'ACCT_123');
  assert.equal(requests[0].url, 'https://api.paystack.co/subaccount');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[1].url, 'https://api.paystack.co/subaccount/ACCT_123');
  assert.equal(requests[1].options.method, 'PUT');
  for (const request of requests) {
    assert.deepEqual(JSON.parse(request.options.body), details);
    assert.equal(request.options.headers.Authorization, 'Bearer sk_test_controlled');
  }
});

test('Paystack mobile-money payout helpers create recipients and initiate transfers', async (t) => {
  const requests = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    requests.push({ url, options });
    const data = url.endsWith('/transfer')
      ? { transfer_code: 'TRF_123', status: 'pending' }
      : { recipient_code: 'RCP_123' };
    return { ok: true, json: async () => ({ status: true, data }) };
  });
  const recipient = {
    type: 'mobile_money',
    name: 'UMaT (Tarkwa)',
    account_number: '0241234567',
    bank_code: 'MTN',
    currency: 'GHS',
  };
  assert.equal(await paymentService.createPaystackTransferRecipient(recipient), 'RCP_123');
  assert.equal(
    await paymentService.updatePaystackTransferRecipient('RCP_123', { name: 'UMaT (Tarkwa)' }),
    'RCP_123'
  );
  const transfer = await paymentService.initiatePaystackTransfer({
    source: 'balance',
    amount: 24000,
    currency: 'GHS',
    recipient: 'RCP_123',
    reference: 'cpmo_unique_reference',
    reason: 'Institution registration fee',
  });

  assert.deepEqual(transfer, { transferCode: 'TRF_123', status: 'pending' });
  assert.equal(requests[0].url, 'https://api.paystack.co/transferrecipient');
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body), recipient);
  assert.equal(requests[1].url, 'https://api.paystack.co/transferrecipient/RCP_123');
  assert.equal(requests[1].options.method, 'PUT');
  assert.equal(requests[2].url, 'https://api.paystack.co/transfer');
  assert.equal(requests[2].options.method, 'POST');
  assert.equal(JSON.parse(requests[2].options.body).amount, 24000);
});

test('new registrations use current prices while pending applications keep their fee snapshot', async (t) => {
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'exists', async () => ({ _id: '507f1f77bcf86cd799439011' }));
  t.mock.method(feeService, 'ensureSettings', async () => ({
    isEnabled: true,
  }));
  const schoolFees = t.mock.method(
    schoolFeeService,
    'getConfiguredSchoolFeeSettings',
    async (school) => {
      assert.equal(school, '507f1f77bcf86cd799439011');
      return {
        school,
        maleFee: 26000,
        femaleFee: 27000,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
    }
  );
  t.mock.method(Member, 'findOne', () => ({ select() { return this; }, lean: async () => null }));

  const memberIdNormalized = Member.withNormalized({ memberId: 'ST-001' }).memberIdNormalized;
  let created;
  let existing = null;
  t.mock.method(RegistrationApplication, 'findOne', async () => existing);
  t.mock.method(RegistrationApplication, 'create', async (input) => {
    created = { ...input, _id: 'new-application' };
    return created;
  });
  const fresh = await paymentService.createPendingRegistration(registrationInput());
  assert.equal(fresh.amount, '270.00');
  assert.equal(created.amount, 27000);
  assert.equal(created.feeSnapshot.school, '507f1f77bcf86cd799439011');
  assert.equal(created.status, 'pending');
  assert.equal(created.registrationData.school, '507f1f77bcf86cd799439011');
  const male = await paymentService.createPendingRegistration(registrationInput({
    memberId: 'ST-002', email: 'kojo@example.com', gender: 'male',
  }));
  assert.equal(male.amount, '260.00');
  assert.equal(created.amount, 26000);

  const snapshot = {
    maleFee: 23000, femaleFee: 24000, school: '507f1f77bcf86cd799439011',
    currency: 'GHS', isEnabled: true,
  };
  const storedData = {
    ...registrationInput({ fullName: 'Ama Old', gender: 'male' }),
    department: 'Engineering',
    memberType: 'non-executive',
    status: 'active',
  };
  existing = {
    _id: 'existing-application',
    memberIdNormalized,
    emailNormalized: 'ama@example.com',
    registrationData: storedData,
    feeSnapshot: snapshot,
    amount: 23000,
    currency: 'GHS',
    status: 'pending',
    activePayment: null,
    save: async () => {},
  };
  const pending = await paymentService.createPendingRegistration(registrationInput());
  assert.equal(pending.amount, '240.00');
  assert.deepEqual(existing.feeSnapshot, snapshot);
  assert.equal(existing.amount, 24000);
  assert.equal(schoolFees.mock.callCount(), 3);
});

test('pending registration rejects when its institution has no fee settings', async (t) => {
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'exists', async () => ({ _id: '507f1f77bcf86cd799439011' }));
  t.mock.method(feeService, 'ensureSettings', async () => ({ isEnabled: true }));
  t.mock.method(schoolFeeService, 'getConfiguredSchoolFeeSettings', async () => {
    throw new Error(schoolFeeService.UNCONFIGURED_FEE_MESSAGE);
  });

  await assert.rejects(
    paymentService.createPendingRegistration(registrationInput()),
    new RegExp(schoolFeeService.UNCONFIGURED_FEE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  );
});

test('pending registration rejects a missing, inactive, or unknown school', async (t) => {
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'exists', async () => null);
  const ensureSettings = t.mock.method(feeService, 'ensureSettings', async () => {
    throw new Error('Fee lookup should not run for an invalid school.');
  });

  await assert.rejects(
    paymentService.createPendingRegistration(registrationInput()),
    /Please select a valid school/,
  );
  assert.equal(ensureSettings.mock.callCount(), 0);
});

test('checkout initialization refreshes legacy fee snapshots from the institution settings', async (t) => {
  const registration = {
    ...registrationInput(),
    department: 'Engineering',
    memberType: 'non-executive',
    status: 'active',
    toObject() {
      return {
        memberId: this.memberId,
        fullName: this.fullName,
        gender: this.gender,
        regionOfBirth: this.regionOfBirth,
        email: this.email,
        phone: this.phone,
        whatsappPhone: this.whatsappPhone,
        school: this.school,
        yearOfAdmission: Number(this.yearOfAdmission),
        certificationType: this.certificationType,
        programmeOfStudy: this.programmeOfStudy,
        department: this.department,
        profileImageUrl: this.profileImageUrl,
        memberType: this.memberType,
        status: this.status,
      };
    },
  };
  const application = {
    _id: '0123456789abcdef01234567',
    registrationData: registration,
    feeSnapshot: { maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true },
    amount: 24000,
    currency: 'GHS',
    status: 'pending',
    activePayment: null,
    save: async () => {},
  };
  let initBody;
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'findById', async () => ({
    paystackSubaccountCode: 'ACCT_INSTITUTION',
  }));
  t.mock.method(feeService, 'ensureSettings', async () => ({
    maleFee: 10000, femaleFee: 11000, currency: 'GHS', isEnabled: true,
  }));
  const schoolFeeLookup = t.mock.method(
    schoolFeeService,
    'getConfiguredSchoolFeeSettings',
    async (school) => ({
      school,
      maleFee: 25000,
      femaleFee: 26000,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    })
  );
  t.mock.method(RegistrationApplication, 'findById', async () => application);
  t.mock.method(Member, 'findOne', () => ({ select() { return this; }, lean: async () => null }));
  t.mock.method(RegistrationPayment, 'create', async (input) => ({
    ...input,
    _id: 'fedcba987654321001234567',
    createdAt: new Date(),
    save: async () => {},
  }));
  t.mock.method(RegistrationApplication, 'findOneAndUpdate', async (_filter, update) => {
    application.activePayment = update.$set.activePayment;
    return application;
  });
  t.mock.method(global, 'fetch', async (_url, options) => {
    initBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/test',
          access_code: 'controlled-access-code',
          reference: initBody.reference,
        },
      }),
    };
  });

  const result = await paymentService.initializePaymentForApplication(application._id, {});
  assert.equal(initBody.amount, 26507);
  assert.equal(initBody.currency, 'GHS');
  assert.equal(initBody.email, 'ama@example.com');
  assert.equal(initBody.subaccount, 'ACCT_INSTITUTION');
  assert.equal(initBody.bearer, 'account');
  assert.equal(result.baseFee, '260.00');
  assert.equal(result.processingFee, '5.07');
  assert.equal(result.amount, '265.07');
  assert.equal(result.accessCode, 'controlled-access-code');
  assert.equal(application.amount, 26507);
  assert.equal(application.feeSnapshot.school, registration.school);
  assert.equal(schoolFeeLookup.mock.calls[0].arguments[0], registration.school);
  assert.equal(global.fetch.mock.calls[0].arguments[0], 'https://api.paystack.co/transaction/initialize');
});

test('checkout initialization rejects when the institution has no payout subaccount', async (t) => {
  const registration = {
    ...registrationInput(),
    toObject() {
      return { ...this };
    },
  };
  const application = {
    _id: '0123456789abcdef01234567',
    registrationData: registration,
    feeSnapshot: {
      maleFee: 23000,
      femaleFee: 24000,
      school: registration.school,
      currency: 'GHS',
      isEnabled: true,
    },
    amount: 24000,
    currency: 'GHS',
    status: 'pending',
    activePayment: null,
    save: async () => {},
  };
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'findById', async () => null);
  t.mock.method(feeService, 'ensureSettings', async () => ({ isEnabled: true }));
  t.mock.method(RegistrationApplication, 'findById', async () => application);
  t.mock.method(Member, 'findOne', () => ({ select() { return this; }, lean: async () => null }));

  await assert.rejects(
    paymentService.initializePaymentForApplication(application._id, {}),
    /Payout details are not configured for this institution/
  );
  assert.equal(application.amount, 24468);
});

test('mobile-money checkout does not use a subaccount and snapshots the transfer recipient', async (t) => {
  const registration = {
    ...registrationInput(),
    toObject() {
      return {
        ...registrationInput(),
        department: 'Engineering',
        memberType: 'non-executive',
        status: 'active',
      };
    },
  };
  const application = {
    _id: '0123456789abcdef01234567',
    registrationData: registration,
    feeSnapshot: {
      maleFee: 23000,
      femaleFee: 24000,
      school: registration.school,
      currency: 'GHS',
      isEnabled: true,
    },
    amount: 24000,
    currency: 'GHS',
    status: 'pending',
    activePayment: null,
    save: async () => {},
  };
  let initBody;
  let createdPayment;
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(Institution, 'findById', async () => ({
    payoutMethod: 'mobile_money',
    paystackTransferRecipientCode: 'RCP_MTN',
  }));
  t.mock.method(feeService, 'ensureSettings', async () => ({ isEnabled: true }));
  t.mock.method(RegistrationApplication, 'findById', async () => application);
  t.mock.method(Member, 'findOne', () => ({ select() { return this; }, lean: async () => null }));
  t.mock.method(RegistrationPayment, 'create', async (input) => {
    createdPayment = input;
    return {
      ...input,
      _id: 'fedcba987654321001234567',
      createdAt: new Date(),
      save: async () => {},
    };
  });
  t.mock.method(RegistrationApplication, 'findOneAndUpdate', async (_filter, update) => {
    application.activePayment = update.$set.activePayment;
    return application;
  });
  t.mock.method(global, 'fetch', async (_url, options) => {
    initBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        status: true,
        data: {
          authorization_url: 'https://checkout.paystack.com/momo',
          access_code: 'momo-access-code',
          reference: initBody.reference,
        },
      }),
    };
  });

  const result = await paymentService.initializePaymentForApplication(application._id, {});
  assert.equal(initBody.amount, 24468);
  assert.equal(Object.hasOwn(initBody, 'subaccount'), false);
  assert.equal(Object.hasOwn(initBody, 'bearer'), false);
  assert.equal(createdPayment.payoutRecipientCode, 'RCP_MTN');
  assert.equal(createdPayment.payoutStatus, 'ready');
  assert.equal(result.baseFee, '240.00');
  assert.equal(result.processingFee, '4.68');
  assert.equal(result.amount, '244.68');
});

test('mobile-money payouts transfer only the base fee and do not start twice', async (t) => {
  const payment = {
    _id: 'payment-momo',
    status: 'success',
    gender: 'male',
    feeSnapshot: { maleFee: 23000, femaleFee: 24000 },
    payoutRecipientCode: 'RCP_MTN',
    payoutStatus: 'ready',
    payoutAttempts: 0,
  };
  let requestBody;
  t.mock.method(RegistrationPayment, 'findById', async () => payment);
  t.mock.method(RegistrationPayment, 'findOneAndUpdate', async (filter, update) => {
    if (payment.payoutStatus !== filter.payoutStatus) return null;
    Object.assign(payment, update.$set);
    payment.payoutAttempts += update.$inc.payoutAttempts;
    return payment;
  });
  t.mock.method(RegistrationPayment, 'updateOne', async (filter, update) => {
    if (payment.payoutReference !== filter.payoutReference ||
        payment.payoutStatus !== filter.payoutStatus) return { modifiedCount: 0 };
    Object.assign(payment, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete payment[key];
    return { modifiedCount: 1 };
  });
  t.mock.method(global, 'fetch', async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return {
      ok: true,
      json: async () => ({
        status: true,
        data: { transfer_code: 'TRF_MTN', status: 'pending' },
      }),
    };
  });

  assert.equal(await paymentService.processInstitutionPayout(payment._id), 'pending');
  assert.equal(requestBody.amount, 23000);
  assert.equal(requestBody.recipient, 'RCP_MTN');
  assert.equal(requestBody.source, 'balance');
  assert.equal(payment.payoutStatus, 'pending');
  assert.equal(payment.payoutAttempts, 1);
  assert.equal(await paymentService.processInstitutionPayout(payment._id), 'pending');
  assert.equal(global.fetch.mock.callCount(), 1);
});

test('mobile-money payout failures are stored for admin retry with the Paystack reason', async (t) => {
  const payment = {
    _id: 'payment-momo-failed',
    status: 'success',
    gender: 'female',
    feeSnapshot: { maleFee: 23000, femaleFee: 24000 },
    payoutRecipientCode: 'RCP_MTN',
    payoutStatus: 'ready',
    payoutAttempts: 0,
  };
  t.mock.method(RegistrationPayment, 'findById', async () => payment);
  t.mock.method(RegistrationPayment, 'findOneAndUpdate', async (_filter, update) => {
    Object.assign(payment, update.$set);
    payment.payoutAttempts += update.$inc.payoutAttempts;
    return payment;
  });
  t.mock.method(RegistrationPayment, 'updateOne', async (_filter, update) => {
    Object.assign(payment, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(global, 'fetch', async () => ({
    ok: false,
    json: async () => ({ status: false, message: 'Insufficient balance for transfer.' }),
  }));

  assert.equal(await paymentService.processInstitutionPayout(payment._id), 'failed');
  assert.equal(payment.payoutStatus, 'failed');
  assert.match(payment.payoutError, /Insufficient balance/);
  assert.equal(payment.payoutAttempts, 1);
});

test('a super-admin payout retry starts a new idempotent transfer attempt', async (t) => {
  const payment = {
    _id: 'payment-momo-retry',
    reference: 'cp_momo_retry',
    status: 'success',
    gender: 'male',
    feeSnapshot: { maleFee: 23000, femaleFee: 24000 },
    payoutRecipientCode: 'RCP_MTN',
    payoutStatus: 'failed',
    payoutAttempts: 1,
  };
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(RegistrationPayment, 'findOne', async () => payment);
  t.mock.method(RegistrationPayment, 'findById', async () => payment);
  t.mock.method(RegistrationPayment, 'findOneAndUpdate', async (_filter, update) => {
    Object.assign(payment, update.$set);
    if (update.$inc) payment.payoutAttempts += update.$inc.payoutAttempts;
    return payment;
  });
  t.mock.method(RegistrationPayment, 'updateOne', async (_filter, update) => {
    Object.assign(payment, update.$set);
    return { modifiedCount: 1 };
  });
  t.mock.method(global, 'fetch', async () => ({
    ok: true,
    json: async () => ({
      status: true,
      data: { transfer_code: 'TRF_RETRY', status: 'pending' },
    }),
  }));

  const result = await paymentService.retryInstitutionPayout(payment.reference);
  assert.deepEqual(result, { reference: payment.reference, payoutStatus: 'pending' });
  assert.equal(payment.payoutAttempts, 2);
  assert.match(payment.payoutReference, /^cpmo_[a-f0-9]{32}$/);
});

test('signed Paystack transfer webhooks update the saved institution payout state', async (t) => {
  const payment = {
    _id: 'payment-momo-webhook',
    reference: 'cp_momo_webhook',
    payoutReference: 'cpmo_transfer_reference',
    payoutStatus: 'pending',
  };
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(RegistrationPayment, 'findOne', async () => payment);
  t.mock.method(RegistrationPayment, 'findOneAndUpdate', async (_filter, update) => {
    Object.assign(payment, update.$set);
    for (const key of Object.keys(update.$unset || {})) delete payment[key];
    return payment;
  });
  const event = {
    event: 'transfer.success',
    data: { reference: payment.payoutReference, transfer_code: 'TRF_MTN' },
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest('hex');
  const result = await paymentService.processWebhook(
    rawBody,
    `t=${timestamp},v1=whk_test:${signature}`
  );
  assert.deepEqual(result, {
    received: true,
    status: 'success',
    reference: payment.reference,
  });
  assert.equal(payment.payoutStatus, 'success');
  assert.equal(payment.payoutTransferCode, 'TRF_MTN');
});

test('verified Paystack success activates exactly one matching member across repeated verification', async (t) => {
  const data = fixture();
  const { sendVerificationEmail, resendVerificationEmail, emailEvents } = mockPaymentWorld(t, data);
  t.mock.method(crypto, 'randomBytes', () => Buffer.alloc(32, 0xab));
  const createMember = Member.create;
  const startedAt = Date.now();
  const response = await paymentService.verifyPayment(data.payment.reference);
  const completedAt = Date.now();
  const memberData = createMember.mock.calls[0].arguments[0];
  assert.equal(response.status, 'success');
  assert.equal(response.baseFee, '225.60');
  assert.equal(response.processingFee, '4.40');
  assert.equal(response.amount, '230.00');
  assert.equal(response.reference, data.payment.reference);
  assert.equal(memberData.isVerified, false);
  assert.equal(String(memberData.school), data.member.school);
  assert.equal(
    memberData.verificationToken,
    crypto.createHash('sha256').update(Buffer.alloc(32, 0xab).toString('hex')).digest('hex')
  );
  assert.notEqual(memberData.verificationToken, Buffer.alloc(32, 0xab).toString('hex'));
  assert.ok(memberData.verificationTokenExpires.getTime() >= startedAt + 24 * 60 * 60 * 1000);
  assert.ok(memberData.verificationTokenExpires.getTime() <= completedAt + 24 * 60 * 60 * 1000);
  assert.equal(sendVerificationEmail.mock.callCount(), 1);
  assert.equal(sendVerificationEmail.mock.calls[0].arguments[0], data.member.email);
  assert.equal(
    crypto.createHash('sha256').update(sendVerificationEmail.mock.calls[0].arguments[1]).digest('hex'),
    memberData.verificationToken
  );
  assert.deepEqual(emailEvents, ['committed', 'email-attempt', 'email-sent']);
  assert.equal(data.payment.status, 'success');
  assert.equal(data.application.status, 'completed');
  assert.equal(
    global.fetch.mock.calls[0].arguments[0],
    `https://api.paystack.co/transaction/verify/${data.payment.reference}`
  );
  const repeated = await paymentService.verifyPayment(data.payment.reference);
  assert.equal(repeated.status, 'success');
  assert.equal(createMember.mock.callCount(), 1);
  assert.equal(sendVerificationEmail.mock.callCount(), 1);
  assert.equal(resendVerificationEmail.mock.callCount(), 1);
  assert.deepEqual(emailEvents, ['committed', 'email-attempt', 'email-sent', 'resend-check']);
});

test('transactional registration activation creates audit records in ordered mode', async (t) => {
  const data = fixture();
  const session = {};
  const { createAudit, emailEvents } = mockPaymentWorld(t, data, session);

  const result = await paymentService.verifyPayment(data.payment.reference);

  assert.equal(result.status, 'success');
  assert.equal(createAudit.mock.calls[0].arguments[0].length, 2);
  assert.deepEqual(createAudit.mock.calls[0].arguments[1], { session, ordered: true });
  assert.deepEqual(emailEvents, ['committed', 'email-attempt', 'email-sent']);
});

test('verification email failures clear the new token and propagate after payment commits', async (t) => {
  const data = fixture();
  const { sendVerificationEmail, resendVerificationEmail, emailEvents } =
    mockPaymentWorld(t, data, null, new Error('SMTP unavailable.'));
  let cleanup;
  t.mock.method(Member, 'updateOne', async (filter, update) => {
    cleanup = { filter, update };
    return { modifiedCount: 1 };
  });

  await assert.rejects(paymentService.verifyPayment(data.payment.reference), /SMTP unavailable/);

  const rawToken = sendVerificationEmail.mock.calls[0].arguments[1];
  assert.deepEqual(cleanup, {
    filter: {
      _id: data.member._id,
      verificationToken: crypto.createHash('sha256').update(rawToken).digest('hex'),
    },
    update: { $unset: { verificationToken: 1, verificationTokenExpires: 1 } },
  });
  assert.deepEqual(emailEvents, ['committed', 'email-attempt']);
  assert.equal(data.application.status, 'completed');
  const retry = await paymentService.verifyPayment(data.payment.reference);
  assert.equal(retry.status, 'success');
  assert.equal(resendVerificationEmail.mock.callCount(), 1);
  assert.deepEqual(emailEvents, ['committed', 'email-attempt', 'resend-check']);
});

for (const state of ['pending', 'failed', 'abandoned', 'reversed']) {
  test(`Paystack ${state} verification does not activate a member`, async (t) => {
    const data = fixture();
    data.transaction.status = state;
    mockPaymentWorld(t, data);
    const createMember = Member.create;
    const result = await paymentService.verifyPayment(data.payment.reference);
    assert.equal(result.status, state);
    assert.equal(createMember.mock.callCount(), 0);
    assert.equal(data.payment.status, state === 'pending' ? 'pending' : state);
    assert.equal(data.application.activePayment, data.payment._id);
  });
}

for (const changes of [
  { reference: 'cp_another_reference' },
  { amount: 24000 },
  { currency: 'USD' },
  { customer: { email: 'other@example.com' } },
]) {
  test(`Paystack transaction mismatch (${Object.keys(changes)[0]}) is rejected before activation`, async (t) => {
    const data = fixture();
    Object.assign(data.transaction, changes);
    mockPaymentWorld(t, data);
    const createMember = Member.create;
    await assert.rejects(paymentService.verifyPayment(data.payment.reference), /do not match/);
    assert.equal(createMember.mock.callCount(), 0);
    assert.equal(data.application.status, 'pending');
  });
}

test('duplicate signed charge.success webhooks are awaited and idempotent', async (t) => {
  const data = fixture();
  mockPaymentWorld(t, data);
  const createMember = Member.create;
  const event = {
    event: 'charge.success',
    data: data.transaction,
  };
  const rawBody = Buffer.from(JSON.stringify(event));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest('hex');
  const header = `t=${timestamp},v1=whk_test:${signature}`;

  assert.deepEqual(await paymentService.processWebhook(rawBody, header), {
    received: true, status: 'success', reference: data.payment.reference,
  });
  assert.deepEqual(await paymentService.processWebhook(rawBody, header), {
    received: true, status: 'success', reference: data.payment.reference,
  });
  assert.equal(createMember.mock.callCount(), 1);
});

test('invalid webhook signatures and mismatched registration metadata are rejected', async (t) => {
  const data = fixture();
  mockPaymentWorld(t, data);
  const rawBody = Buffer.from(JSON.stringify({ event: 'charge.success', data: data.transaction }));
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest('hex');
  await assert.rejects(
    paymentService.processWebhook(rawBody, `t=${timestamp},v1=whk_test:${'0'.repeat(128)}`),
    /Invalid Paystack webhook signature/
  );
  data.transaction.metadata.registration_id = 'another-application';
  const mismatchedBody = Buffer.from(JSON.stringify({ event: 'charge.success', data: data.transaction }));
  const mismatchSignature = crypto.createHmac('sha512', process.env.PAYSTACK_WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), mismatchedBody]))
    .digest('hex');
  await assert.rejects(
    paymentService.processWebhook(mismatchedBody, `t=${timestamp},v1=whk_test:${mismatchSignature}`),
    /do not match/
  );
  assert.equal(data.application.status, 'pending');
});
