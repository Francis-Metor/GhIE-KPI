const mongoose = require('mongoose');
const { FeeSettings } = require('../models');
const { HttpError } = require('../lib/http');
const registrationFeeService = require('./registration-fee.service');
const { formatPesewas, parseGhsToPesewas } = registrationFeeService;

const UNCONFIGURED_FEE_MESSAGE =
  'Payment amount not yet configured for your school — contact your administrator.';

function validSchoolId(value) {
  if (!mongoose.isObjectIdOrHexString(value)) throw new HttpError(400, 'A valid school is required.');
  return String(value);
}

function publicSettings(settings, school) {
  return {
    school: String(settings?.school || school),
    maleFee: formatPesewas(settings?.maleFee ?? 0),
    femaleFee: formatPesewas(settings?.femaleFee ?? 0),
    currency: 'GHS',
    updatedAt: settings?.updatedAt || null,
  };
}

async function getSchoolFeeSettings(school) {
  const schoolId = validSchoolId(school);
  const settings = await FeeSettings.findOne({ school: schoolId }).lean();
  return publicSettings(settings, schoolId);
}

async function getConfiguredSchoolFeeSettings(school) {
  const schoolId = validSchoolId(school);
  const settings = await FeeSettings.findOne({ school: schoolId }).lean();
  if (!settings) throw new HttpError(400, UNCONFIGURED_FEE_MESSAGE);
  return settings;
}

async function getPublicSchoolFeeSettings(school) {
  const settings = await getConfiguredSchoolFeeSettings(school);
  const paymentSettings = await registrationFeeService.ensureSettings();
  return {
    ...publicSettings(settings, settings.school),
    isEnabled: paymentSettings.isEnabled,
  };
}

async function updateSchoolFeeSettings(school, input = {}) {
  const schoolId = validSchoolId(school);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Provide one or more valid fee settings.');
  }
  const keys = Object.keys(input);
  if (!keys.length || keys.some((key) => !['maleFee', 'femaleFee'].includes(key))) {
    throw new HttpError(400, 'Provide one or more valid fee settings.');
  }

  const changes = {};
  if (Object.hasOwn(input, 'maleFee')) changes.maleFee = parseGhsToPesewas(input.maleFee, 'Male fee');
  if (Object.hasOwn(input, 'femaleFee')) changes.femaleFee = parseGhsToPesewas(input.femaleFee, 'Female fee');
  const update = { $set: { ...changes, updatedAt: new Date() } };
  const options = { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true };

  let settings;
  try {
    settings = await FeeSettings.findOneAndUpdate({ school: schoolId }, update, options);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    settings = await FeeSettings.findOneAndUpdate(
      { school: schoolId },
      update,
      { ...options, upsert: false }
    );
    if (!settings) throw error;
  }
  return publicSettings(settings, schoolId);
}

module.exports = {
  UNCONFIGURED_FEE_MESSAGE,
  getSchoolFeeSettings,
  getConfiguredSchoolFeeSettings,
  getPublicSchoolFeeSettings,
  updateSchoolFeeSettings,
};
