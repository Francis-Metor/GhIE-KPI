const test = require('node:test');
const assert = require('node:assert/strict');
const feeService = require('../../services/registration-fee.service');
const paymentService = require('../../services/registration-payment.service');
const memberRegistrationService = require('../../services/member-registration.service');

test('GHS amounts convert to integer pesewas without rounding', () => {
  assert.equal(feeService.parseGhsToPesewas('230', 'fee'), 23000);
  assert.equal(feeService.parseGhsToPesewas('240.5', 'fee'), 24050);
  assert.equal(feeService.parseGhsToPesewas(0, 'fee'), 0);
  assert.equal(feeService.formatPesewas(24005), '240.05');
  assert.throws(() => feeService.parseGhsToPesewas('-1', 'fee'), /non-negative/);
  assert.throws(() => feeService.parseGhsToPesewas('1.001', 'fee'), /two decimal places/);
  assert.throws(() => feeService.parseGhsToPesewas('1e2', 'fee'), /two decimal places/);
  assert.throws(() => feeService.parseGhsToPesewas('90071992547410', 'fee'), /too large/);
});

test('processing fees are added and rounded to the nearest pesewa', () => {
  assert.deepEqual(feeService.chargeBreakdown(5000), {
    baseFee: 5000,
    processingFee: 98,
    amount: 5098,
  });
  assert.deepEqual(feeService.chargeBreakdown(26000), {
    baseFee: 26000,
    processingFee: 507,
    amount: 26507,
  });
  assert.throws(() => feeService.chargeBreakdown(-1), /non-negative/);
});

test('male and female registration choices use their matching fee', () => {
  assert.deepEqual(feeService.DEFAULTS, {
    maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true,
  });
  const fees = { maleFee: 23000, femaleFee: 24000 };
  assert.equal(feeService.feeForGender(fees, 'male'), 23000);
  assert.equal(feeService.feeForGender(fees, 'female'), 24000);
  assert.equal(feeService.feeForGender({ maleFee: 25000, femaleFee: 25500 }, 'male'), 25000);
  assert.equal(feeService.feeForGender(fees, 'male'), 23000);
  assert.throws(() => feeService.feeForGender(fees, 'invalid'), /Gender is not valid/);
});

test('registration requires a supported gender before checkout', () => {
  const input = {
    memberId: 'ST-001', fullName: 'Ama Mensah', gender: 'male', regionOfBirth: 'Ashanti',
    email: 'ama@example.com', phone: '0240000000', whatsappPhone: '0240000000',
    school: '507f1f77bcf86cd799439011',
    yearOfAdmission: '2022', certificationType: 'BSC',
    programmeOfStudy: 'Engineering', profileImageUrl: 'data:image/jpeg;base64,abc=',
  };
  for (const gender of ['male', 'female']) {
    assert.equal(memberRegistrationService.prepareRegistration({ ...input, gender }).gender, gender);
  }
  assert.throws(
    () => memberRegistrationService.prepareRegistration({ ...input, gender: '' }),
    /Gender is required/
  );
  for (const gender of ['other', 'prefer-not-to-say']) {
    assert.throws(() => memberRegistrationService.prepareRegistration({ ...input, gender }), /Gender is not valid/);
  }
  assert.equal(memberRegistrationService.prepareRegistration(input).department, 'Engineering');
  assert.throws(
    () => memberRegistrationService.prepareRegistration({ ...input, email: 'invalid' }),
    /Email is not valid/
  );
  assert.throws(
    () => memberRegistrationService.prepareRegistration({ ...input, school: 'not-an-object-id' }),
    /Please select a valid school/
  );
  assert.throws(
    () => memberRegistrationService.prepareRegistration({ ...input, school: '' }),
    /Please select a valid school/
  );
  assert.throws(
    () => memberRegistrationService.prepareRegistration({ ...input, profileImageUrl: '' }),
    /Profile photo is required/
  );
});

test('Paystack webhook validation checks timestamped v1 signatures across secret rotation', () => {
  const crypto = require('crypto');
  const body = Buffer.from('{"event":"charge.success"}');
  const nowMs = 1760270400000;
  const timestamp = Math.floor(nowMs / 1000);
  const active = 'whsec_active_signing_secret';
  const previous = 'whsec_previous_signing_secret';
  const message = Buffer.concat([Buffer.from(`${timestamp}.`), body]);
  const activeSignature = crypto.createHmac('sha512', active).update(message).digest('hex');
  const previousSignature = crypto.createHmac('sha512', previous).update(message).digest('hex');
  const header = `t=${timestamp},v1=whk_active:${activeSignature},v1=whk_previous:${previousSignature}`;
  assert.equal(paymentService.validWebhookSignature(body, header, [active, previous], nowMs), true);
  assert.deepEqual(paymentService.parseWebhookSignature(header, nowMs).signatures, [activeSignature, previousSignature]);
  assert.equal(paymentService.validWebhookSignature(body, header, [active], nowMs), true);
  const paddedTimestamp = `0${timestamp}`;
  const paddedSignature = crypto.createHmac('sha512', active)
    .update(Buffer.concat([Buffer.from(`${paddedTimestamp}.`), body]))
    .digest('hex');
  assert.equal(paymentService.validWebhookSignature(
    body, `t=${paddedTimestamp},v1=whk_active:${paddedSignature}`, [active], nowMs
  ), true);
  assert.equal(paymentService.validWebhookSignature(Buffer.from('different'), header, [active], nowMs), false);
  assert.equal(paymentService.validWebhookSignature(body, header, ['test-secret'], nowMs), false);
  assert.equal(paymentService.validWebhookSignature(body, `t=${timestamp - 301},v1=whk_active:${activeSignature}`, [active], nowMs), false);
  assert.equal(paymentService.validWebhookSignature(body, `t=${timestamp},v1=${activeSignature}`, [active], nowMs), false);
});

test('Paystack API success and transaction success are evaluated independently', () => {
  const pending = paymentService.extractPaystackData(true, {
    status: true,
    data: { status: 'pending', reference: 'cp_pending' },
  });
  assert.equal(pending.status, 'pending');
  assert.throws(() => paymentService.extractPaystackData(false, {
    status: true,
    data: { status: 'success', reference: 'cp_untrusted' },
  }), /Paystack request failed/);
  assert.throws(() => paymentService.extractPaystackData(true, {
    status: false,
    data: { status: 'success', reference: 'cp_untrusted' },
  }), /Paystack request failed/);
  assert.throws(
    () => paymentService.extractPaystackData(false, {
      status: false,
      message: 'Could not resolve account name. Check parameters or try again.',
    }),
    /Paystack request failed: Could not resolve account name/
  );
});

test('verified transaction comparisons bind reference, pesewas, currency, and applicant email', () => {
  const payment = {
    reference: 'cp_expected',
    amount: 23000,
    currency: 'GHS',
    applicantEmail: 'ama@example.com',
  };
  const transaction = {
    reference: 'cp_expected', amount: 23000, currency: 'GHS',
    customer: { email: 'ama@example.com' },
  };
  assert.equal(paymentService.transactionMatches(payment, transaction), true);
  assert.equal(paymentService.transactionMatches(payment, { ...transaction, reference: 'cp_other' }), false);
  assert.equal(paymentService.transactionMatches(payment, { ...transaction, amount: 24000 }), false);
  assert.equal(paymentService.transactionMatches(payment, { ...transaction, currency: 'USD' }), false);
  assert.equal(paymentService.transactionMatches(payment, {
    ...transaction, customer: { email: 'other@example.com' },
  }), false);
});
