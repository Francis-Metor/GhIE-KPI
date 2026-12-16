const db = require('../lib/db/connect');
const { HttpError } = require('../lib/http');
const { RegistrationFeeSettings, AuditLog } = require('../models');
const { runInTransaction } = require('../lib/db/withTransaction');

const SETTINGS_ID = 'registration-fees';
const PROCESSING_FEE_RATE = 0.0195;
const DEFAULTS = { maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true };

function parseGhsToPesewas(value, label) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new HttpError(400, `${label} must be a valid GHS amount.`);
  }
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    throw new HttpError(400, `${label} must be non-negative with no more than two decimal places.`);
  }
  const [whole, fraction = ''] = text.split('.');
  const pesewas = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(pesewas)) throw new HttpError(400, `${label} is too large.`);
  return pesewas;
}

function formatPesewas(amount) {
  return `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
}

function chargeBreakdown(baseFee) {
  if (!Number.isSafeInteger(baseFee) || baseFee < 0) {
    throw new HttpError(400, 'Base fee must be a non-negative GHS amount in pesewas.');
  }
  const amount = Math.round(baseFee * (1 + PROCESSING_FEE_RATE));
  if (!Number.isSafeInteger(amount)) throw new HttpError(400, 'Charged amount is too large.');
  return { baseFee, processingFee: amount - baseFee, amount };
}

async function ensureSettings() {
  await db.connectDB();
  try {
    return await RegistrationFeeSettings.findByIdAndUpdate(
      SETTINGS_ID,
      { $setOnInsert: DEFAULTS },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const settings = await RegistrationFeeSettings.findById(SETTINGS_ID);
    if (!settings) throw error;
    return settings;
  }
}

function publicSettings(settings) {
  return {
    maleFee: formatPesewas(settings.maleFee),
    femaleFee: formatPesewas(settings.femaleFee),
    currency: settings.currency,
    isEnabled: settings.isEnabled,
  };
}

async function getPublicSettings() {
  const settings = await ensureSettings();
  return publicSettings(settings);
}

async function getAdminSettings() {
  const settings = await ensureSettings();
  await settings.populate('updatedBy', 'displayName email');
  return {
    ...publicSettings(settings),
    updatedAt: settings.updatedAt,
    updatedBy: settings.updatedBy ? {
      id: String(settings.updatedBy._id),
      name: settings.updatedBy.displayName || settings.updatedBy.email,
      email: settings.updatedBy.email,
    } : null,
  };
}

async function updateSettings(input, actor) {
  await db.connectDB();
  const allowed = new Set(['maleFee', 'femaleFee', 'isEnabled']);
  const keys = Object.keys(input || {});
  if (!keys.length || keys.some((key) => !allowed.has(key))) {
    throw new HttpError(400, 'Provide one or more valid fee settings.');
  }

  const changes = {};
  if (Object.hasOwn(input, 'maleFee')) changes.maleFee = parseGhsToPesewas(input.maleFee, 'Male fee');
  if (Object.hasOwn(input, 'femaleFee')) changes.femaleFee = parseGhsToPesewas(input.femaleFee, 'Female fee');
  if (Object.hasOwn(input, 'isEnabled')) {
    if (typeof input.isEnabled !== 'boolean') throw new HttpError(400, 'Payment enablement must be true or false.');
    changes.isEnabled = input.isEnabled;
  }

  await ensureSettings();
  await runInTransaction(async (session) => {
    const query = RegistrationFeeSettings.findById(SETTINGS_ID);
    if (session) query.session(session);
    const settings = await query;
    const before = {
      maleFee: settings.maleFee,
      femaleFee: settings.femaleFee,
      isEnabled: settings.isEnabled,
      currency: settings.currency,
    };
    Object.assign(settings, changes, { updatedBy: actor._id });
    if (session) await settings.save({ session });
    else await settings.save();
    const after = {
      maleFee: settings.maleFee,
      femaleFee: settings.femaleFee,
      isEnabled: settings.isEnabled,
      currency: settings.currency,
    };
    const event = {
      actor: actor._id,
      actorRole: 'admin',
      action: 'registration.fees.update',
      targetType: 'RegistrationFeeSettings',
      summary: 'Registration fee settings updated',
      before,
      after,
    };
    if (session) await AuditLog.create([event], { session });
    else await AuditLog.create(event);
  });
  return getAdminSettings();
}

function feeForGender(settings, gender) {
  if (gender === 'male') return settings.maleFee;
  if (gender === 'female') return settings.femaleFee;
  throw new HttpError(400, 'Gender is not valid.');
}

module.exports = {
  SETTINGS_ID,
  DEFAULTS,
  PROCESSING_FEE_RATE,
  parseGhsToPesewas,
  formatPesewas,
  chargeBreakdown,
  ensureSettings,
  getPublicSettings,
  getAdminSettings,
  updateSettings,
  feeForGender,
};
