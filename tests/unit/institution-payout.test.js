const test = require('node:test');
const assert = require('node:assert/strict');
const { Institution } = require('../../models');
const registrationPaymentService = require('../../services/registration-payment.service');
const institutionPayoutService = require('../../services/institution-payout.service');

const institutionId = '507f1f77bcf86cd799439011';

test('resolveAccount validates the institution and query before returning Paystack account name', async (t) => {
  const exists = t.mock.method(Institution, 'exists', async ({ _id }) => (
    _id === institutionId ? { _id } : null
  ));
  const resolvePaystackAccount = t.mock.method(
    registrationPaymentService,
    'resolvePaystackAccount',
    async () => 'Resolved Account'
  );

  assert.deepEqual(await institutionPayoutService.resolveAccount(institutionId, {
    bankCode: ' 057 ',
    accountNumber: ' 0123456789 ',
  }), { account_name: 'Resolved Account' });
  assert.deepEqual(exists.mock.calls[0].arguments[0], { _id: institutionId });
  assert.deepEqual(resolvePaystackAccount.mock.calls[0].arguments, ['057', '0123456789']);

  await assert.rejects(
    institutionPayoutService.resolveAccount('invalid-id', { bankCode: '057', accountNumber: '123' }),
    { status: 404 }
  );
  await assert.rejects(
    institutionPayoutService.resolveAccount(institutionId, { bankCode: '057' }),
    { status: 400 }
  );
  await assert.rejects(
    institutionPayoutService.resolveAccount('507f1f77bcf86cd799439012', {
      bankCode: '057',
      accountNumber: '123',
    }),
    { status: 404 }
  );
  assert.equal(resolvePaystackAccount.mock.callCount(), 1);
});

test('listPayoutBanks defaults to regular banks and accepts mobile money explicitly', async (t) => {
  const listPaystackBanks = t.mock.method(
    registrationPaymentService,
    'listPaystackBanks',
    async (type) => [{ type }]
  );

  assert.deepEqual(await institutionPayoutService.listPayoutBanks(), {
    banks: [{ type: 'ghipss' }],
  });
  assert.deepEqual(await institutionPayoutService.listPayoutBanks('mobile_money'), {
    banks: [{ type: 'mobile_money' }],
  });
  await assert.rejects(institutionPayoutService.listPayoutBanks('invalid'), { status: 400 });
  assert.deepEqual(listPaystackBanks.mock.calls.map((call) => call.arguments[0]), [
    'ghipss',
    'mobile_money',
  ]);
});

test('Ghana mobile money numbers are normalized and invalid numbers rejected', () => {
  assert.equal(institutionPayoutService.normalizeGhanaMobileNumber('0241234567'), '0241234567');
  assert.equal(institutionPayoutService.normalizeGhanaMobileNumber('+233 24 123 4567'), '0241234567');
  assert.equal(institutionPayoutService.normalizeGhanaMobileNumber('233-24-123-4567'), '0241234567');
  assert.throws(
    () => institutionPayoutService.normalizeGhanaMobileNumber('12345'),
    /valid Ghanaian mobile number/
  );
});

test('savePayoutSettings creates once, updates thereafter, and stores resolved payout details', async (t) => {
  let institution = {
    _id: institutionId,
    name: 'UMaT (Tarkwa)',
    paystackSubaccountCode: null,
  };
  t.mock.method(Institution, 'findById', async () => institution);
  const listPaystackBanks = t.mock.method(
    registrationPaymentService,
    'listPaystackBanks',
    async () => [{ code: '057', name: 'Example Bank' }]
  );
  const resolvePaystackAccount = t.mock.method(
    registrationPaymentService,
    'resolvePaystackAccount',
    async () => 'Paystack Resolved Name'
  );
  const createSubaccount = t.mock.method(
    registrationPaymentService,
    'createPaystackSubaccount',
    async () => 'ACCT_NEW'
  );
  const updateSubaccount = t.mock.method(
    registrationPaymentService,
    'updatePaystackSubaccount',
    async (code) => code
  );
  const findByIdAndUpdate = t.mock.method(Institution, 'findByIdAndUpdate', async (id, update) => {
    institution = { ...institution, ...update.$set };
    return institution;
  });

  const saved = await institutionPayoutService.savePayoutSettings(institutionId, {
    payoutMethod: 'bank',
    bankCode: '057',
    accountNumber: '0123456789',
  });
  const update = findByIdAndUpdate.mock.calls[0].arguments[1].$set;
  assert.deepEqual(listPaystackBanks.mock.calls[0].arguments, ['ghipss']);
  assert.deepEqual(resolvePaystackAccount.mock.calls[0].arguments, ['057', '0123456789']);
  assert.deepEqual(createSubaccount.mock.calls[0].arguments, [{
    business_name: 'UMaT (Tarkwa)',
    settlement_bank: '057',
    account_number: '0123456789',
    percentage_charge: 1.95,
  }]);
  assert.equal(updateSubaccount.mock.callCount(), 0);
  assert.equal(update.payoutMethod, 'bank');
  assert.equal(update.bankCode, '057');
  assert.equal(update.accountNumber, '0123456789');
  assert.equal(update.accountName, 'Paystack Resolved Name');
  assert.equal(update.paystackSubaccountCode, 'ACCT_NEW');
  assert.ok(update.payoutVerifiedAt instanceof Date);
  assert.equal(saved.accountName, 'Paystack Resolved Name');
  assert.equal(saved.paystackSubaccountCode, 'ACCT_NEW');
  assert.deepEqual(findByIdAndUpdate.mock.calls[0].arguments[2], {
    new: true,
    runValidators: true,
  });

  const edited = await institutionPayoutService.savePayoutSettings(institutionId, {
    payoutMethod: 'bank',
    bankCode: '057',
    accountNumber: '0987654321',
  });
  assert.equal(createSubaccount.mock.callCount(), 1);
  assert.deepEqual(updateSubaccount.mock.calls[0].arguments, [
    'ACCT_NEW',
    {
      business_name: 'UMaT (Tarkwa)',
      settlement_bank: '057',
      account_number: '0987654321',
      percentage_charge: 1.95,
    },
  ]);
  assert.equal(edited.paystackSubaccountCode, 'ACCT_NEW');

  await assert.rejects(institutionPayoutService.savePayoutSettings(institutionId, {
    payoutMethod: 'bank',
    bankCode: '057',
    accountNumber: '1234567890',
    accountName: 'Manually typed name',
  }), { status: 400 });
  await assert.rejects(institutionPayoutService.savePayoutSettings(institutionId, {
    payoutMethod: 'cash',
    bankCode: '057',
    accountNumber: '1234567890',
  }), { status: 400 });
  assert.equal(findByIdAndUpdate.mock.callCount(), 2);
});

test('savePayoutSettings creates a Paystack MoMo recipient without inventing a verified account name', async (t) => {
  let institution = {
    _id: institutionId,
    name: 'UMaT (Tarkwa)',
    payoutMethod: undefined,
    accountName: 'Old bank account name',
    paystackSubaccountCode: 'ACCT_BANK',
  };
  t.mock.method(Institution, 'findById', async () => institution);
  const listPaystackBanks = t.mock.method(
    registrationPaymentService,
    'listPaystackBanks',
    async () => [{ code: 'MTN', name: 'MTN Mobile Money' }]
  );
  const resolveAccount = t.mock.method(registrationPaymentService, 'resolvePaystackAccount', async () => {
    throw new Error('Mobile money must not use bank account resolution.');
  });
  const createRecipient = t.mock.method(
    registrationPaymentService,
    'createPaystackTransferRecipient',
    async () => 'RCP_MTN'
  );
  const findByIdAndUpdate = t.mock.method(Institution, 'findByIdAndUpdate', async (_id, update) => {
    institution = { ...institution, ...update.$set };
    for (const key of Object.keys(update.$unset || {})) delete institution[key];
    return institution;
  });

  const saved = await institutionPayoutService.savePayoutSettings(institutionId, {
    payoutMethod: 'mobile_money',
    bankCode: 'MTN',
    accountNumber: '+233 24 123 4567',
  });
  assert.deepEqual(listPaystackBanks.mock.calls[0].arguments, ['mobile_money']);
  assert.deepEqual(createRecipient.mock.calls[0].arguments, [{
    type: 'mobile_money',
    name: 'UMaT (Tarkwa)',
    account_number: '0241234567',
    bank_code: 'MTN',
    currency: 'GHS',
  }]);
  assert.equal(resolveAccount.mock.callCount(), 0);
  assert.equal(findByIdAndUpdate.mock.calls[0].arguments[1].$unset.accountName, 1);
  assert.equal(saved.accountNumber, '0241234567');
  assert.equal(saved.accountName, undefined);
  assert.equal(saved.paystackTransferRecipientCode, 'RCP_MTN');
  assert.equal(saved.paystackSubaccountCode, 'ACCT_BANK');
});
