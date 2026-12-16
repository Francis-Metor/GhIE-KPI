const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  APP_URL, FRONTEND_URL, PAYSTACK_CALLBACK_URL, PAYSTACK_SECRET_KEY,
  PAYSTACK_WEBHOOK_SECRET, PAYSTACK_BASE_URL, PAYSTACK_CURRENCY, isProduction,
} = require('../lib/config/env');
const db = require('../lib/db/connect');
const transactionUtil = require('../lib/db/withTransaction');
const { HttpError } = require('../lib/http');
const { hashVerificationToken } = require('../lib/verification-token');
const emailService = require('../lib/email');
const {
  Member, Institution, AuditLog, RegistrationApplication, RegistrationPayment,
} = require('../models');
const registrationService = require('./member-registration.service');
const registrationFeeService = require('./registration-fee.service');
const feeSettingsService = require('./fee-settings.service');
const emailVerificationService = require('./email-verification.service');
const INITIALIZATION_STALE_MS = 2 * 60 * 1000;
const WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS = 300;

function requirePaystackSecret() {
  if (!PAYSTACK_SECRET_KEY) throw new HttpError(503, 'Paystack payments are not configured.');
  return PAYSTACK_SECRET_KEY;
}

function requireWebhookSecrets() {
  const secrets = String(PAYSTACK_WEBHOOK_SECRET || '')
    .split(',')
    .map((secret) => secret.trim())
    .filter(Boolean);
  if (!secrets.length || secrets.some((secret) => !/^whsec_.+/.test(secret))) {
    throw new HttpError(503, 'Paystack webhook signing secrets are not configured correctly.');
  }
  return secrets;
}

function callbackUrl(req) {
  const base = FRONTEND_URL || APP_URL || (!isProduction ? `${req.protocol}://${req.get('host')}` : '');
  if (!base) throw new HttpError(503, 'FRONTEND_URL must be configured for Paystack payments.');
  try {
    const url = PAYSTACK_CALLBACK_URL
      ? new URL(PAYSTACK_CALLBACK_URL)
      : new URL('/member/payment-result.html', base);
    if (isProduction && url.protocol !== 'https:') throw new Error('Production callback must use HTTPS.');
    return url.toString();
  } catch {
    throw new HttpError(503, 'PAYSTACK_CALLBACK_URL must be a valid HTTPS application URL.');
  }
}

async function paystackRequest(path, options = {}, expectArray = false) {
  const secret = requirePaystackSecret();
  let base;
  try {
    base = new URL(PAYSTACK_BASE_URL);
  } catch {
    throw new HttpError(503, 'PAYSTACK_BASE_URL must be a valid Paystack API URL.');
  }
  if (base.origin !== 'https://api.paystack.co' || base.pathname !== '/' || PAYSTACK_CURRENCY !== 'GHS') {
    throw new HttpError(503, 'Paystack API URL or currency configuration is invalid.');
  }
  let response;
  try {
    response = await fetch(`${base.toString().replace(/\/+$/, '')}${path}`, {
      ...options,
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });
  } catch {
    throw new HttpError(502, 'Unable to contact Paystack.');
  }
  const result = await response.json().catch(() => null);
  if (expectArray) {
    if (!response.ok || result?.status !== true || !Array.isArray(result.data)) {
      throw new HttpError(502, paystackFailureMessage(result));
    }
    return result.data;
  }
  return extractPaystackData(response.ok, result);
}

function paystackFailureMessage(payload) {
  const detail = typeof payload?.message === 'string'
    ? payload.message.trim().replace(/\s+/g, ' ').slice(0, 200)
    : '';
  return detail ? `Paystack request failed: ${detail}` : 'Paystack request failed.';
}

function extractPaystackData(httpOk, payload) {
  if (!httpOk || payload?.status !== true || !payload.data ||
      typeof payload.data !== 'object' || Array.isArray(payload.data)) {
    throw new HttpError(502, paystackFailureMessage(payload));
  }
  return payload.data;
}

async function resolvePaystackAccount(bankCode, accountNumber) {
  const query = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
  const data = await paystackRequest(`/bank/resolve?${query}`);
  if (typeof data.account_name !== 'string' || !data.account_name.trim()) {
    throw new HttpError(502, 'Paystack did not return a resolved account name.');
  }
  return data.account_name;
}

async function listPaystackBanks(type) {
  const query = new URLSearchParams({ country: 'ghana', type });
  return paystackRequest(`/bank?${query}`, {}, true);
}

async function createPaystackSubaccount(input) {
  const data = await paystackRequest('/subaccount', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (typeof data.subaccount_code !== 'string' || !data.subaccount_code.trim()) {
    throw new HttpError(502, 'Paystack did not return a subaccount code.');
  }
  return data.subaccount_code;
}

async function updatePaystackSubaccount(code, input) {
  const data = await paystackRequest(`/subaccount/${encodeURIComponent(code)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  if (typeof data.subaccount_code !== 'string' || !data.subaccount_code.trim()) {
    throw new HttpError(502, 'Paystack did not return a subaccount code.');
  }
  return data.subaccount_code;
}

async function createPaystackTransferRecipient(input) {
  const data = await paystackRequest('/transferrecipient', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if (typeof data.recipient_code !== 'string' || !data.recipient_code.trim()) {
    throw new HttpError(502, 'Paystack did not return a transfer recipient code.');
  }
  return data.recipient_code;
}

async function updatePaystackTransferRecipient(code, input) {
  const data = await paystackRequest(`/transferrecipient/${encodeURIComponent(code)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  if (typeof data.recipient_code !== 'string' || !data.recipient_code.trim()) {
    throw new HttpError(502, 'Paystack did not return a transfer recipient code.');
  }
  return data.recipient_code;
}

async function initiatePaystackTransfer(input) {
  const data = await paystackRequest('/transfer', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  const supportedStatuses = new Set([
    'pending', 'success', 'failed', 'otp', 'received', 'blocked', 'reversed', 'abandoned',
  ]);
  if (typeof data.transfer_code !== 'string' || !data.transfer_code.trim() ||
      typeof data.status !== 'string' || !supportedStatuses.has(data.status)) {
    throw new HttpError(502, 'Paystack did not return a valid transfer status.');
  }
  return {
    transferCode: data.transfer_code,
    status: data.status,
    message: typeof data.message === 'string' ? data.message.trim().slice(0, 160) : '',
  };
}

function checkoutResult(payment) {
  const amounts = paymentAmountFields(payment);
  return {
    reference: payment.reference,
    authorizationUrl: payment.authorizationUrl,
    accessCode: payment.accessCode,
    ...amounts,
    currency: payment.currency,
  };
}

function paymentAmountFields(payment) {
  const baseFee = payment.feeSnapshot
    ? registrationFeeService.feeForGender(payment.feeSnapshot, payment.gender)
    : payment.amount;
  const expectedCharge = registrationFeeService.chargeBreakdown(baseFee);
  const isLegacyBaseCharge = payment.amount === baseFee;
  if (!Number.isSafeInteger(payment.amount) ||
      (!isLegacyBaseCharge && payment.amount !== expectedCharge.amount)) {
    throw new HttpError(409, 'The payment fee breakdown is inconsistent.');
  }
  return {
    baseFee: registrationFeeService.formatPesewas(baseFee),
    processingFee: registrationFeeService.formatPesewas(
      isLegacyBaseCharge ? 0 : expectedCharge.processingFee
    ),
    amount: registrationFeeService.formatPesewas(payment.amount),
  };
}

function feeSnapshotData(settings, school) {
  return {
    maleFee: settings.maleFee,
    femaleFee: settings.femaleFee,
    school,
    currency: 'GHS',
    isEnabled: settings.isEnabled,
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy?._id || settings.updatedBy,
  };
}

async function resolveApplicationFeeSnapshot(application, data, isEnabled) {
  const savedSnapshot = application.feeSnapshot?.toObject
    ? application.feeSnapshot.toObject()
    : application.feeSnapshot;
  const snapshotSchool = savedSnapshot?.school?._id || savedSnapshot?.school;
  if (savedSnapshot && String(snapshotSchool || '') === String(data.school)) {
    return savedSnapshot;
  }

  const schoolSettings = await feeSettingsService.getConfiguredSchoolFeeSettings(data.school);
  const feeSnapshot = feeSnapshotData({ ...schoolSettings, isEnabled }, data.school);
  application.feeSnapshot = feeSnapshot;
  application.amount = registrationFeeService.chargeBreakdown(
    registrationFeeService.feeForGender(feeSnapshot, data.gender)
  ).amount;
  application.currency = 'GHS';
  await application.save();
  return feeSnapshot;
}

async function requireInstitutionPayout(school) {
  const institution = await Institution.findById(school);
  if (institution?.payoutMethod === 'mobile_money') {
    if (!institution.paystackTransferRecipientCode) {
      throw new HttpError(503, 'Mobile-money payout details are not configured for this institution. Contact your administrator.');
    }
    return {
      method: 'mobile_money',
      recipientCode: institution.paystackTransferRecipientCode,
    };
  }
  if (!institution?.paystackSubaccountCode) {
    throw new HttpError(503, 'Payout details are not configured for this institution. Contact your administrator.');
  }
  return { method: 'bank', subaccountCode: institution.paystackSubaccountCode };
}

async function applicationCharge(application, feeSnapshot, gender) {
  if (application.currency !== feeSnapshot.currency) {
    throw new HttpError(409, 'The registration fee snapshot is inconsistent.');
  }
  const breakdown = registrationFeeService.chargeBreakdown(
    registrationFeeService.feeForGender(feeSnapshot, gender)
  );
  if (application.amount !== breakdown.amount) {
    if (application.amount !== breakdown.baseFee) {
      throw new HttpError(409, 'The registration fee snapshot is inconsistent.');
    }
    application.amount = breakdown.amount;
    await application.save();
  }
  return breakdown;
}

function registrationDataMatches(stored, submitted) {
  const values = stored?.toObject ? stored.toObject() : stored;
  return values && Object.keys(submitted).every((key) => (
    key === 'school'
      ? String(values[key] || '') === String(submitted[key] || '')
      : values[key] === submitted[key]
  ));
}

async function assertMemberNotRegistered(data) {
  const memberIdNormalized = Member.withNormalized({ memberId: data.memberId }).memberIdNormalized;
  const existingMember = await Member.findOne({
    $or: [{ memberIdNormalized }, { email: data.email }],
  }).select('_id').lean();
  if (existingMember) {
    throw new HttpError(409, 'A member with this student reference number or email is already registered.');
  }
  return memberIdNormalized;
}

async function findOrCreateApplication(data, amount, feeSnapshot) {
  const memberIdNormalized = Member.withNormalized({ memberId: data.memberId }).memberIdNormalized;
  let application = await RegistrationApplication.findOne({
    $or: [{ memberIdNormalized }, { emailNormalized: data.email }],
  });
  if (application) {
    if (application.status === 'completed') {
      throw new HttpError(409, 'This registration has already been completed.');
    }
    if (application.memberIdNormalized !== memberIdNormalized) {
      throw new HttpError(409, 'A pending registration already exists for this email address.');
    }
    if (application.registrationData.email !== data.email) {
      throw new HttpError(409, 'A pending registration already exists for this student reference number.');
    }
    if (application.activePayment && !registrationDataMatches(application.registrationData, data)) {
      throw new HttpError(409, 'A pending registration already exists for this student reference number.');
    }
    const savedSnapshot = application.feeSnapshot?.toObject
      ? application.feeSnapshot.toObject()
      : application.feeSnapshot;
    const snapshotSchool = savedSnapshot?.school?._id || savedSnapshot?.school;
    const snapshotMatchesSchool = String(snapshotSchool || '') === String(data.school);
    if (!application.activePayment &&
        (!registrationDataMatches(application.registrationData, data) || !snapshotMatchesSchool)) {
      const snapshot = snapshotMatchesSchool ? savedSnapshot : feeSnapshot;
      application.registrationData = data;
      application.amount = registrationFeeService.feeForGender(snapshot, data.gender);
      application.currency = snapshot.currency;
      if (!snapshotMatchesSchool) application.feeSnapshot = snapshot;
      await application.save();
    }
    if (!application.feeSnapshot) {
      application.amount = amount;
      application.currency = 'GHS';
      application.feeSnapshot = feeSnapshot;
      await application.save();
    }
    return application;
  }

  try {
    return await RegistrationApplication.create({
      memberIdNormalized,
      emailNormalized: data.email,
      registrationData: data,
      amount,
      currency: 'GHS',
      feeSnapshot,
      status: 'pending',
    });
  } catch (error) {
    if (error?.code !== 11000) throw error;
    application = await RegistrationApplication.findOne({
      $or: [{ memberIdNormalized }, { emailNormalized: data.email }],
    });
    if (application?.memberIdNormalized === memberIdNormalized &&
        application?.status === 'pending' && application.registrationData?.email === data.email &&
        registrationDataMatches(application.registrationData, data)) return application;
    if (application?.emailNormalized === data.email) {
      throw new HttpError(409, 'A pending registration already exists for this email address.');
    }
    throw new HttpError(409, 'A pending registration already exists for this student reference number.');
  }
}

async function startPayment(application, data, amount, req, feeSnapshot, payout) {
  if (application.activePayment) {
    const active = await RegistrationPayment.findById(application.activePayment);
    if (active?.status === 'pending' && active.authorizationUrl) return checkoutResult(active);
    if (active?.status === 'pending' && !active.authorizationUrl) {
      if (Date.now() - active.createdAt.getTime() < INITIALIZATION_STALE_MS) {
        throw new HttpError(409, 'A payment attempt is already being prepared. Please try again shortly.');
      }
      await markPaymentState(active, application, 'failed');
      application.activePayment = null;
    }
    if (active?.status === 'failed') {
      application.activePayment = null;
      await application.save();
    }
  }

  const baseFee = registrationFeeService.feeForGender(feeSnapshot, data.gender);
  const breakdown = registrationFeeService.chargeBreakdown(baseFee);
  if (breakdown.amount !== amount) {
    throw new HttpError(409, 'The registration fee snapshot is inconsistent.');
  }

  const payment = await RegistrationPayment.create({
    application: application._id,
    reference: `cp_${crypto.randomBytes(16).toString('hex')}`,
    applicantEmail: data.email,
    gender: data.gender,
    amount,
    currency: PAYSTACK_CURRENCY,
    feeSnapshot,
    payoutRecipientCode: payout.method === 'mobile_money' ? payout.recipientCode : undefined,
    payoutStatus: payout.method === 'mobile_money' ? 'ready' : 'not_required',
    status: 'pending',
  });
  const claimed = await RegistrationApplication.findOneAndUpdate(
    { _id: application._id, status: 'pending', activePayment: null },
    { $set: { activePayment: payment._id } },
    { new: true }
  );
  if (!claimed) {
    await RegistrationPayment.deleteOne({ _id: payment._id });
    const current = await RegistrationApplication.findById(application._id);
    if (current?.activePayment) {
      const active = await RegistrationPayment.findById(current.activePayment);
      if (active?.status === 'pending' && active.authorizationUrl) return checkoutResult(active);
    }
    throw new HttpError(409, 'A payment attempt is already being prepared. Please try again shortly.');
  }

  try {
    const paystackPayload = {
      email: data.email,
      amount,
      currency: PAYSTACK_CURRENCY,
      reference: payment.reference,
      callback_url: callbackUrl(req),
      metadata: {
        registration_id: String(application._id),
        registration_payment_id: String(payment._id),
        applicant_gender: data.gender,
        fee_amount_pesewas: baseFee,
        processing_fee_pesewas: breakdown.processingFee,
        charged_amount_pesewas: amount,
        fee_currency: PAYSTACK_CURRENCY,
        fee_snapshot_updated_at: feeSnapshot.updatedAt?.toISOString() || null,
        custom_fields: [
          { display_name: 'Registration ID', variable_name: 'registration_id', value: String(application._id) },
          { display_name: 'Applicant gender', variable_name: 'applicant_gender', value: data.gender },
          { display_name: 'Registration fee (pesewas)', variable_name: 'fee_amount_pesewas', value: String(baseFee) },
          { display_name: 'Processing fee (pesewas)', variable_name: 'processing_fee_pesewas', value: String(breakdown.processingFee) },
          { display_name: 'Charged amount (pesewas)', variable_name: 'charged_amount_pesewas', value: String(amount) },
        ],
      },
    };
    if (payout.method === 'bank') {
      paystackPayload.subaccount = payout.subaccountCode;
      paystackPayload.bearer = 'account';
    }
    const dataFromPaystack = await paystackRequest('/transaction/initialize', {
      method: 'POST',
      body: JSON.stringify(paystackPayload),
    });
    if (!dataFromPaystack.authorization_url || !dataFromPaystack.access_code ||
        dataFromPaystack.reference !== payment.reference) {
      throw new Error('Paystack did not return a checkout URL.');
    }
    const checkout = new URL(dataFromPaystack.authorization_url);
    if (checkout.protocol !== 'https:' || checkout.hostname !== 'checkout.paystack.com') {
      throw new Error('Paystack returned an unexpected checkout URL.');
    }
    payment.authorizationUrl = dataFromPaystack.authorization_url;
    payment.accessCode = dataFromPaystack.access_code;
    await payment.save();
    return checkoutResult(payment);
  } catch (error) {
    await RegistrationPayment.updateOne(
      { _id: payment._id, status: 'pending' },
      { $set: { status: 'failed', failedAt: new Date() } }
    );
    await RegistrationApplication.updateOne(
      { _id: application._id, activePayment: payment._id, status: 'pending' },
      { $set: { activePayment: null } }
    );
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, 'Unable to start the Paystack payment. Please try again.');
  }
}

async function createPendingRegistration(input) {
  await db.connectDB();
  const data = registrationService.prepareRegistration(input);
  const school = await Institution.exists({ _id: data.school, active: true });
  if (!school) throw new HttpError(400, 'Please select a valid school');
  const [paymentSettings, schoolFeeSettings] = await Promise.all([
    registrationFeeService.ensureSettings(),
    feeSettingsService.getConfiguredSchoolFeeSettings(data.school),
  ]);
  if (!paymentSettings.isEnabled) throw new HttpError(403, 'Member registration payments are currently disabled.');
  const amount = registrationFeeService.feeForGender(schoolFeeSettings, data.gender);
  const feeSnapshot = feeSnapshotData({
    ...schoolFeeSettings,
    isEnabled: paymentSettings.isEnabled,
  }, data.school);
  await assertMemberNotRegistered(data);
  const application = await findOrCreateApplication(data, amount, feeSnapshot);
  return {
    registrationId: String(application._id),
    amount: registrationFeeService.formatPesewas(application.amount),
    currency: application.currency,
    status: application.status,
  };
}

async function initializePaymentForApplication(registrationId, req) {
  await db.connectDB();
  const cleanId = String(registrationId || '').trim();
  if (!mongoose.isValidObjectId(cleanId)) throw new HttpError(400, 'A valid registration ID is required.');
  const application = await RegistrationApplication.findById(cleanId);
  if (!application) throw new HttpError(404, 'Registration was not found.');
  if (application.status !== 'pending') throw new HttpError(409, 'This registration is no longer payable.');
  if (!application.registrationData) throw new HttpError(409, 'The pending registration data could not be loaded.');

  const data = registrationService.prepareRegistration(application.registrationData.toObject());
  const currentSettings = await registrationFeeService.ensureSettings();
  if (application.activePayment) {
    const active = await RegistrationPayment.findById(application.activePayment);
    if (active?.status === 'pending' && active.authorizationUrl) {
      const matchesApplication = String(active.application) === String(application._id) &&
        active.applicantEmail === data.email &&
        active.gender === data.gender &&
        active.amount === application.amount &&
        active.currency === application.currency;
      if (!matchesApplication) throw new HttpError(409, 'The active payment does not match this registration.');
      return checkoutResult(active);
    }
  }
  if (!currentSettings.isEnabled) {
    throw new HttpError(403, 'Member registration payments are currently disabled.');
  }
  const feeSnapshot = await resolveApplicationFeeSnapshot(
    application,
    data,
    currentSettings.isEnabled
  );
  const breakdown = await applicationCharge(application, feeSnapshot, data.gender);
  await assertMemberNotRegistered(data);
  const payout = await requireInstitutionPayout(data.school);
  return startPayment(application, data, breakdown.amount, req, feeSnapshot, payout);
}

async function initializePayment(input, req) {
  const registration = await createPendingRegistration(input);
  return initializePaymentForApplication(registration.registrationId, req);
}

function transactionMatches(payment, data) {
  const customerEmail = data?.customer?.email;
  return data?.reference === payment.reference &&
    Number.isSafeInteger(data.amount) &&
    data.amount === payment.amount &&
    data.currency === 'GHS' &&
    payment.currency === 'GHS' &&
    (!customerEmail || String(customerEmail).trim().toLowerCase() === payment.applicantEmail);
}

function paymentIsSuccessful(payment) {
  return Boolean(payment && (payment.status === 'success' || payment.status === 'successful'));
}

async function processInstitutionPayout(paymentId) {
  const payment = await RegistrationPayment.findById(paymentId);
  if (!payment || !paymentIsSuccessful(payment) || !payment.payoutRecipientCode) return null;
  if (payment.payoutStatus !== 'ready') return payment.payoutStatus;

  const payoutReference = `cpmo_${crypto.randomBytes(16).toString('hex')}`;
  const claimed = await RegistrationPayment.findOneAndUpdate(
    {
      _id: payment._id,
      status: { $in: ['success', 'successful'] },
      payoutStatus: 'ready',
      payoutRecipientCode: payment.payoutRecipientCode,
    },
    {
      $set: {
        payoutStatus: 'processing',
        payoutReference,
        payoutAttemptedAt: new Date(),
      },
      $inc: { payoutAttempts: 1 },
      $unset: { payoutError: 1 },
    },
    { new: true }
  );
  if (!claimed) {
    const latest = await RegistrationPayment.findById(payment._id);
    return latest?.payoutStatus || null;
  }

  let transfer;
  try {
    const amount = registrationFeeService.feeForGender(claimed.feeSnapshot, claimed.gender);
    transfer = await initiatePaystackTransfer({
      source: 'balance',
      amount,
      currency: 'GHS',
      recipient: claimed.payoutRecipientCode,
      reference: payoutReference,
      reason: 'Institution registration fee',
    });
  } catch (error) {
    await RegistrationPayment.updateOne(
      { _id: claimed._id, payoutReference, payoutStatus: 'processing' },
      {
        $set: {
          payoutStatus: 'failed',
          payoutError: String(error.message || 'Unable to initiate institution payout.').slice(0, 200),
        },
      }
    );
    return 'failed';
  }

  await RegistrationPayment.updateOne(
    { _id: claimed._id, payoutReference, payoutStatus: 'processing' },
    {
      $set: {
        payoutStatus: transfer.status,
        payoutTransferCode: transfer.transferCode,
        ...(transfer.status === 'otp'
          ? { payoutError: 'Paystack requires transfer OTP approval before this payout can continue.' }
          : transfer.status === 'failed'
            ? {
              payoutError: transfer.message ||
                'Paystack reports that the institution transfer failed.',
            }
            : {}),
      },
      ...(['otp', 'failed'].includes(transfer.status) ? {} : { $unset: { payoutError: 1 } }),
    }
  );
  return transfer.status;
}

async function retryInstitutionPayout(reference) {
  await db.connectDB();
  const cleanReference = String(reference || '').trim();
  if (!cleanReference || cleanReference.length > 100) {
    throw new HttpError(400, 'A valid payment reference is required.');
  }
  const payment = await RegistrationPayment.findOne({ reference: cleanReference });
  if (!payment) throw new HttpError(404, 'Payment reference was not found.');
  if (!paymentIsSuccessful(payment) || !payment.payoutRecipientCode) {
    throw new HttpError(409, 'This payment has no eligible mobile-money payout.');
  }
  if (payment.payoutStatus !== 'failed') {
    throw new HttpError(409, 'Only failed institution payouts can be retried.');
  }
  const retry = await RegistrationPayment.findOneAndUpdate(
    {
      _id: payment._id,
      status: { $in: ['success', 'successful'] },
      payoutStatus: 'failed',
    },
    {
      $set: { payoutStatus: 'ready' },
      $unset: { payoutError: 1 },
    },
    { new: true }
  );
  if (!retry) throw new HttpError(409, 'The institution payout changed before it could be retried.');
  const status = await processInstitutionPayout(retry._id);
  return { reference: cleanReference, payoutStatus: status };
}

async function processTransferWebhook(eventName, data) {
  if (!data || typeof data.reference !== 'string' || !data.reference) {
    throw new HttpError(400, 'Paystack transfer event is incomplete.');
  }
  await db.connectDB();
  const payment = await RegistrationPayment.findOne({ payoutReference: data.reference });
  if (!payment) return { received: true, ignored: true };

  const payoutStatus = eventName === 'transfer.success'
    ? 'success'
    : eventName === 'transfer.reversed' ? 'reversed' : 'failed';
  const changes = {
    payoutStatus,
    ...(typeof data.transfer_code === 'string' ? { payoutTransferCode: data.transfer_code } : {}),
  };
  if (payoutStatus === 'failed') {
    changes.payoutError = String(data.reason || 'Paystack reports that the transfer failed.').slice(0, 200);
  }
  const updated = await RegistrationPayment.findOneAndUpdate(
    {
      _id: payment._id,
      payoutReference: data.reference,
      payoutStatus: { $in: ['processing', 'pending', 'otp', 'received', 'blocked'] },
    },
    {
      $set: changes,
      ...(payoutStatus === 'failed' ? {} : { $unset: { payoutError: 1 } }),
    },
    { new: true }
  );
  return {
    received: true,
    status: updated?.payoutStatus || payment.payoutStatus,
    reference: payment.reference,
  };
}

function metadataMatchesPayment(payment, transaction) {
  const metadata = transaction?.metadata;
  if (!metadata || typeof metadata !== 'object') return true;
  if (metadata.registration_id !== undefined &&
      String(metadata.registration_id) !== String(payment.application)) return false;
  if (metadata.registration_payment_id !== undefined &&
      String(metadata.registration_payment_id) !== String(payment._id)) return false;
  return true;
}

function transactionIdMatches(payment, transaction) {
  const savedId = payment.paystackTransactionId || payment.providerTransactionId;
  return !savedId || String(savedId) === String(transaction.id);
}

async function loadPaymentApplication(payment) {
  const application = await RegistrationApplication.findById(payment.application);
  if (!application) throw new HttpError(409, 'The payment is not linked to a registration.');
  if (application.amount !== payment.amount || application.currency !== payment.currency ||
      String(application.activePayment || '') !== String(payment._id)) {
    throw new HttpError(409, 'The payment does not match the active registration attempt.');
  }

  let applicant;
  if (application.status === 'pending' && application.registrationData) {
    applicant = application.registrationData;
  } else if (application.status === 'completed' && application.member) {
    applicant = await Member.findById(application.member);
  }
  if (!applicant || applicant.email?.toLowerCase() !== payment.applicantEmail ||
      applicant.gender !== payment.gender) {
    throw new HttpError(409, 'The payment applicant does not match the registration.');
  }
  return application;
}

async function markPaymentState(payment, status) {
  const timestampField = {
    failed: 'failedAt',
    abandoned: 'abandonedAt',
    reversed: 'reversedAt',
    pending: null,
  }[status];
  if (timestampField === undefined) throw new Error('Unsupported Paystack payment status.');
  const set = { status };
  if (timestampField) set[timestampField] = new Date();
  const unset = {};
  for (const field of ['failedAt', 'abandonedAt', 'reversedAt']) {
    if (field !== timestampField) unset[field] = 1;
  }

  const updated = await RegistrationPayment.findOneAndUpdate(
    { _id: payment._id, status: { $nin: ['success', 'successful'] } },
    { $set: set, $unset: unset },
    { new: true }
  );
  const latest = updated || await RegistrationPayment.findById(payment._id);
  if (!latest) throw new HttpError(404, 'Payment reference was not found.');
  if (paymentIsSuccessful(latest)) return 'success';
  return latest.status;
}

function publicMember(member) {
  return { fullName: member.fullName };
}

async function finalizePayment(paymentId, transaction) {
  let verificationEmail;
  let retryVerificationEmail;
  const result = await transactionUtil.runInTransaction(async (session) => {
    verificationEmail = null;
    retryVerificationEmail = null;
    const paymentQuery = RegistrationPayment.findById(paymentId);
    if (session) paymentQuery.session(session);
    const payment = await paymentQuery;
    if (!payment) throw new HttpError(404, 'Payment reference was not found.');

    const applicationQuery = RegistrationApplication.findById(payment.application);
    if (session) applicationQuery.session(session);
    const application = await applicationQuery;
    if (!application) throw new HttpError(404, 'Registration application was not found.');
    if (transaction.status !== 'success' || !transactionMatches(payment, transaction) ||
        !metadataMatchesPayment(payment, transaction) ||
        transaction.id === undefined || transaction.id === null ||
        !transactionIdMatches(payment, transaction)) {
      throw new HttpError(502, 'The verified Paystack transaction does not match the registration.');
    }

    if (paymentIsSuccessful(payment)) {
      if (!application.member) throw new HttpError(500, 'The completed registration could not be loaded.');
      const memberQuery = Member.findById(application.member);
      if (session) memberQuery.session(session);
      const member = await memberQuery;
      if (member?.isVerified !== true) retryVerificationEmail = member?.email;
      return successResult(payment, member);
    }

    let member;
    if (String(application.activePayment || '') !== String(payment._id) ||
        application.amount !== payment.amount || application.currency !== payment.currency) {
      throw new HttpError(409, 'The payment does not match the active registration attempt.');
    }
    let completedNow = false;
    let createdMember = false;
    if (application.status === 'completed' && application.member) {
      const memberQuery = Member.findById(application.member);
      if (session) memberQuery.session(session);
      member = await memberQuery;
    } else if (application.status === 'pending' && application.registrationData) {
      const registrationData = application.registrationData.toObject();
      if (registrationData.email.toLowerCase() !== payment.applicantEmail ||
          registrationData.gender !== payment.gender) {
        throw new HttpError(409, 'The payment applicant does not match the registration.');
      }
      const rawVerificationToken = crypto.randomBytes(32).toString('hex');
      const memberData = {
        ...registrationData,
        registrationApplication: application._id,
        status: 'active',
        isVerified: false,
        verificationToken: hashVerificationToken(rawVerificationToken),
        verificationTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      };
      try {
        member = session
          ? (await Member.create([memberData], { session }))[0]
          : await Member.create(memberData);
        createdMember = true;
      } catch (error) {
        if (session || error?.code !== 11000) throw error;
        member = await Member.findOne({ registrationApplication: application._id });
        if (!member) throw error;
      }

      const applicationUpdate = await RegistrationApplication.updateOne(
        { _id: application._id, status: 'pending', activePayment: payment._id },
        {
          $set: { status: 'completed', member: member._id, completedAt: new Date() },
          $unset: { registrationData: 1 },
        },
        session ? { session } : undefined
      );
      if (applicationUpdate.modifiedCount) {
        completedNow = true;
        if (createdMember) {
          verificationEmail = {
            memberId: member._id,
            email: member.email,
            rawToken: rawVerificationToken,
            tokenHash: memberData.verificationToken,
          };
        }
      } else {
        const latestQuery = RegistrationApplication.findById(application._id);
        if (session) latestQuery.session(session);
        const latest = await latestQuery;
        if (latest?.status !== 'completed' || String(latest.member) !== String(member._id) ||
            String(latest.activePayment) !== String(payment._id)) {
          throw new HttpError(409, 'The registration has already been completed by another payment.');
        }
      }
    } else {
      throw new HttpError(409, 'The registration cannot be activated from its current state.');
    }

    if (!member) throw new HttpError(500, 'The activated member could not be loaded.');
    if (member.isVerified !== true) retryVerificationEmail = member.email;
    const paymentUpdate = await RegistrationPayment.updateOne(
      { _id: payment._id, status: { $nin: ['success', 'successful'] } },
      {
        $set: {
          status: 'success',
          providerTransactionId: String(transaction.id),
          paystackTransactionId: String(transaction.id),
          verifiedAt: new Date(),
          paidAt: new Date(),
        },
      },
      session ? { session } : undefined
    );
    if (!paymentUpdate.modifiedCount) {
      const latestQuery = RegistrationPayment.findById(payment._id);
      if (session) latestQuery.session(session);
      const latest = await latestQuery;
      if (!paymentIsSuccessful(latest)) throw new HttpError(409, 'The payment could not be finalized.');
      return successResult(latest, member);
    }

    const audit = {
      actorRole: 'system',
      action: 'registration.payment.success',
      targetType: 'RegistrationApplication',
      targetId: application._id,
      summary: `Registration payment ${payment.reference} verified`,
      metadata: { reference: payment.reference, amount: payment.amount, currency: payment.currency },
    };
    const audits = [audit];
    if (completedNow) {
      audits.unshift({
        actorRole: 'system',
        action: 'member.create',
        targetType: 'Member',
        targetId: member._id,
        summary: `Member ${member.memberId} registered online after verified payment`,
      });
    }
    if (session) await AuditLog.create(audits, { session, ordered: true });
    else await AuditLog.create(audits);

    return successResult(payment, member);
  });

  await processInstitutionPayout(paymentId);
  if (verificationEmail) {
    try {
      await emailService.sendVerificationEmail(verificationEmail.email, verificationEmail.rawToken);
    } catch (error) {
      await Member.updateOne(
        { _id: verificationEmail.memberId, verificationToken: verificationEmail.tokenHash },
        { $unset: { verificationToken: 1, verificationTokenExpires: 1 } }
      );
      throw error;
    }
  } else if (retryVerificationEmail) {
    await emailVerificationService.resendVerificationEmail(retryVerificationEmail);
  }
  return result;
}

function successResult(payment, member) {
  if (!member) throw new HttpError(500, 'The completed registration could not be loaded.');
  return {
    status: 'success',
    reference: payment.reference,
    ...paymentAmountFields(payment),
    currency: payment.currency,
    member: publicMember(member),
  };
}

function paymentStatusResult(payment, status = payment.status) {
  return {
    status,
    reference: payment.reference,
    ...paymentAmountFields(payment),
    currency: payment.currency,
  };
}

async function verifyPayment(reference) {
  await db.connectDB();
  const cleanReference = String(reference || '').trim();
  if (!cleanReference || cleanReference.length > 100) throw new HttpError(400, 'A valid payment reference is required.');

  const payment = await RegistrationPayment.findOne({ reference: cleanReference });
  if (!payment) throw new HttpError(404, 'Payment reference was not found.');
  if (paymentIsSuccessful(payment)) {
    const application = await RegistrationApplication.findById(payment.application).populate('member');
    if (!application || String(application.activePayment) !== String(payment._id) ||
        String(application._id) !== String(payment.application) ||
        application.member?.email?.toLowerCase() !== payment.applicantEmail ||
        application.member?.gender !== payment.gender) {
      throw new HttpError(409, 'The completed registration does not match this payment.');
    }
    if (application.member.isVerified !== true) {
      await emailVerificationService.resendVerificationEmail(application.member.email);
    }
    await processInstitutionPayout(payment._id);
    return successResult(payment, application.member);
  }
  const application = await loadPaymentApplication(payment);
  const transaction = await paystackRequest(`/transaction/verify/${encodeURIComponent(cleanReference)}`);
  if (!transactionMatches(payment, transaction) || !metadataMatchesPayment(payment, transaction)) {
    throw new HttpError(502, 'The verified payment details do not match the registration.');
  }
  if (transaction.status === 'success') {
    if (transaction.id === undefined || transaction.id === null) {
      throw new HttpError(502, 'Paystack did not return a transaction identifier.');
    }
    return finalizePayment(payment._id, transaction);
  }
  if (['failed', 'abandoned', 'reversed'].includes(transaction.status)) {
    const status = await markPaymentState(payment, transaction.status);
    return paymentStatusResult(payment, status);
  }
  const status = await markPaymentState(payment, 'pending');
  return paymentStatusResult(payment, status);
}

async function retryPayment(reference, req) {
  await db.connectDB();
  const cleanReference = String(reference || '').trim();
  if (!cleanReference || cleanReference.length > 100) throw new HttpError(400, 'A valid payment reference is required.');
  const payment = await RegistrationPayment.findOne({ reference: cleanReference });
  if (!payment) throw new HttpError(404, 'Payment reference was not found.');
  if (!['failed', 'abandoned'].includes(payment.status)) {
    throw new HttpError(409, 'This payment cannot be retried yet.');
  }
  const application = await RegistrationApplication.findById(payment.application);
  if (!application || application.status !== 'pending') {
    throw new HttpError(409, 'This registration cannot be retried.');
  }
  if (!application.registrationData) throw new HttpError(409, 'The pending registration data could not be loaded.');
  if (String(application.activePayment || '') === String(payment._id)) {
    application.activePayment = null;
    await application.save();
  }
  const settings = await registrationFeeService.ensureSettings();
  if (!settings.isEnabled) throw new HttpError(403, 'Member registration payments are currently disabled.');
  const data = registrationService.prepareRegistration(application.registrationData.toObject());
  const feeSnapshot = await resolveApplicationFeeSnapshot(application, data, settings.isEnabled);
  const breakdown = await applicationCharge(application, feeSnapshot, data.gender);
  const payout = await requireInstitutionPayout(data.school);
  return startPayment(application, data, breakdown.amount, req, feeSnapshot, payout);
}

function parseWebhookSignature(header, nowMs = Date.now()) {
  if (typeof header !== 'string' || header.length > 8192) return null;
  let timestamp;
  let timestampText;
  const signatures = [];
  for (const component of header.split(',')) {
    const equals = component.indexOf('=');
    if (equals < 1) continue;
    const name = component.slice(0, equals).trim();
    const value = component.slice(equals + 1).trim();
    if (name === 't') {
      if (timestamp !== undefined || !/^\d{1,12}$/.test(value)) return null;
      timestamp = Number(value);
      timestampText = value;
    } else if (name === 'v1') {
      const separator = value.indexOf(':');
      if (separator < 1) return null;
      const keyId = value.slice(0, separator);
      const digest = value.slice(separator + 1);
      if (!/^whk_[A-Za-z0-9_-]+$/.test(keyId) || !/^[a-f0-9]{128}$/.test(digest)) return null;
      signatures.push(digest);
    }
  }
  if (!Number.isSafeInteger(timestamp) || !signatures.length) return null;
  const nowSeconds = Math.floor(nowMs / 1000);
  if (Math.abs(nowSeconds - timestamp) > WEBHOOK_TIMESTAMP_TOLERANCE_SECONDS) return null;
  return { timestamp, timestampText, signatures };
}

function validWebhookSignature(rawBody, header, configuredSecrets, nowMs = Date.now()) {
  if (!Buffer.isBuffer(rawBody)) return false;
  const parsed = parseWebhookSignature(header, nowMs);
  const secrets = (Array.isArray(configuredSecrets) ? configuredSecrets : String(configuredSecrets || '').split(','))
    .map((secret) => String(secret).trim())
    .filter((secret) => secret.startsWith('whsec_'));
  if (!parsed || !secrets.length) return false;

  let valid = false;
  const signedMessage = Buffer.concat([Buffer.from(`${parsed.timestampText}.`), rawBody]);
  for (const secret of secrets) {
    const expected = crypto.createHmac('sha512', secret).update(signedMessage).digest();
    for (const signature of parsed.signatures) {
      const supplied = Buffer.from(signature, 'hex');
      valid = crypto.timingSafeEqual(expected, supplied) || valid;
    }
  }
  return valid;
}

async function processWebhook(rawBody, signature) {
  const secrets = requireWebhookSecrets();
  if (!validWebhookSignature(rawBody, signature, secrets)) {
    throw new HttpError(401, 'Invalid Paystack webhook signature.');
  }

  let event;
  try {
    event = JSON.parse(rawBody.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Paystack webhook body is not valid JSON.');
  }
  if (['transfer.success', 'transfer.failed', 'transfer.reversed'].includes(event?.event)) {
    return processTransferWebhook(event.event, event.data);
  }
  if (event?.event !== 'charge.success') return { received: true, ignored: true };
  const data = event.data;
  if (!data?.reference || data.status !== 'success') {
    throw new HttpError(400, 'Paystack charge.success event is incomplete.');
  }

  await db.connectDB();
  const payment = await RegistrationPayment.findOne({ reference: String(data.reference) });
  if (!payment) throw new HttpError(404, 'Paystack payment reference was not found.');
  await loadPaymentApplication(payment);
  if (!transactionMatches(payment, data) || !metadataMatchesPayment(payment, data) ||
      data.id === undefined || data.id === null) {
    throw new HttpError(502, 'Paystack webhook payment details do not match the registration.');
  }
  const finalized = await finalizePayment(payment._id, data);
  return { received: true, status: finalized.status, reference: payment.reference };
}

module.exports = {
  createPendingRegistration,
  initializePaymentForApplication,
  initializePayment,
  verifyPayment,
  retryPayment,
  processWebhook,
  extractPaystackData,
  resolvePaystackAccount,
  listPaystackBanks,
  createPaystackSubaccount,
  updatePaystackSubaccount,
  createPaystackTransferRecipient,
  updatePaystackTransferRecipient,
  initiatePaystackTransfer,
  processInstitutionPayout,
  retryInstitutionPayout,
  parseWebhookSignature,
  validWebhookSignature,
  transactionMatches,
  transactionIdMatches,
};
