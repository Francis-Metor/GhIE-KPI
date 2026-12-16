const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const db = require('../../lib/db/connect');
const { FeeSettings } = require('../../models');
const { RegistrationFeeSettings } = require('../../models');
const feeSettingsService = require('../../services/fee-settings.service');

const schoolId = '507f1f77bcf86cd799439011';

test('school fee settings return zero defaults when a school has no stored settings', async (t) => {
  const findOne = t.mock.method(FeeSettings, 'findOne', (filter) => {
    assert.deepEqual(filter, { school: schoolId });
    return { lean: async () => null };
  });

  assert.deepEqual(await feeSettingsService.getSchoolFeeSettings(schoolId), {
    school: schoolId, maleFee: '0.00', femaleFee: '0.00', currency: 'GHS', updatedAt: null,
  });
  assert.equal(findOne.mock.callCount(), 1);
});

test('public registration fee lookup returns configured school fees and rejects missing settings', async (t) => {
  const updatedAt = new Date('2026-01-01T00:00:00.000Z');
  t.mock.method(db, 'connectDB', async () => mongoose);
  t.mock.method(FeeSettings, 'findOne', (filter) => {
    assert.deepEqual(filter, { school: schoolId });
    return { lean: async () => ({ school: schoolId, maleFee: 23000, femaleFee: 24000, updatedAt }) };
  });
  t.mock.method(RegistrationFeeSettings, 'findByIdAndUpdate', async () => ({
    maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true,
  }));
  const result = await feeSettingsService.getPublicSchoolFeeSettings(schoolId);
  assert.deepEqual(result, {
    school: schoolId, maleFee: '230.00', femaleFee: '240.00',
    currency: 'GHS', updatedAt, isEnabled: true,
  });

  t.mock.restoreAll();
  t.mock.method(FeeSettings, 'findOne', () => ({ lean: async () => null }));
  await assert.rejects(
    feeSettingsService.getConfiguredSchoolFeeSettings(schoolId),
    { status: 400, message: feeSettingsService.UNCONFIGURED_FEE_MESSAGE },
  );
});

test('school fee settings upsert validates and formats GHS fees', async (t) => {
  const updatedAt = new Date('2026-01-01T00:00:00.000Z');
  const update = t.mock.method(FeeSettings, 'findOneAndUpdate', async (filter, changes, options) => {
    assert.deepEqual(filter, { school: schoolId });
    assert.equal(changes.$set.maleFee, 12345);
    assert.equal(changes.$set.femaleFee, 0);
    assert.ok(changes.$set.updatedAt instanceof Date);
    assert.equal(options.upsert, true);
    assert.equal(options.new, true);
    return { school: new mongoose.Types.ObjectId(schoolId), maleFee: 12345, femaleFee: 0, updatedAt };
  });

  assert.deepEqual(await feeSettingsService.updateSchoolFeeSettings(schoolId, {
    maleFee: '123.45',
    femaleFee: 0,
  }), {
    school: schoolId, maleFee: '123.45', femaleFee: '0.00', currency: 'GHS', updatedAt,
  });
  assert.equal(update.mock.callCount(), 1);
});

test('school fee settings reject invalid schools, unknown fields, and malformed amounts', async () => {
  await assert.rejects(feeSettingsService.getSchoolFeeSettings('not-an-id'), { status: 400 });
  await assert.rejects(feeSettingsService.updateSchoolFeeSettings(schoolId, {}), { status: 400 });
  await assert.rejects(feeSettingsService.updateSchoolFeeSettings(schoolId, { school: schoolId }), { status: 400 });
  await assert.rejects(feeSettingsService.updateSchoolFeeSettings(schoolId, { maleFee: '-1' }), { status: 400 });
});
