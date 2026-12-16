const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isUbidsMember,
  validateApprovedPreview,
  validateLegacySchoolNames,
} = require('../../scripts/migrate-school-data-to-institutions');

test('confirmed assignment preview routes only the exact UBIDS legacy value to UBIDS', () => {
  assert.equal(isUbidsMember({ institution: 'UBIDS' }), true);
  assert.equal(isUbidsMember({ institution: 'ubids' }), true);
  assert.equal(isUbidsMember({ institution: 'trial institution' }), false);

  const members = Array.from({ length: 52 }, (_, index) => ({
    memberId: `member-${index}`,
    institution: '',
  }));
  members[0] = { memberId: 'test1', institution: 'UBIDS' };
  assert.doesNotThrow(() => validateApprovedPreview(members));
  members[1].institution = 'UBIDS';
  assert.throws(() => validateApprovedPreview(members), /confirmed 52-member assignment preview/);
});

test('migration rejects duplicate source school names before writing', () => {
  assert.throws(
    () => validateLegacySchoolNames([{ name: 'UMaT' }, { name: 'UMaT' }]),
    /Duplicate legacy School name/
  );
});
