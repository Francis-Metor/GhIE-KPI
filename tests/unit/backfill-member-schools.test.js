const test = require('node:test');
const assert = require('node:assert/strict');
const { Member, Institution } = require('../../models');
const { backfillMemberSchools } = require('../../scripts/backfill-member-schools');

test('member school backfill matches exact institution names and reports unmatched rows', async (t) => {
  t.mock.method(Institution, 'find', () => ({
    select() { return this; },
    lean: async () => [{ _id: 'school-1', name: 'UMaT (Tarkwa)' }],
  }));
  const updateMany = t.mock.method(Member, 'updateMany', async () => ({ modifiedCount: 2 }));
  const aggregate = t.mock.method(Member, 'aggregate', async () => [{ _id: 'UMaT', count: 1 }]);

  const result = await backfillMemberSchools();

  assert.deepEqual(updateMany.mock.calls[0].arguments, [
    { school: null, institution: 'UMaT (Tarkwa)' },
    { $set: { school: 'school-1' } },
  ]);
  assert.deepEqual(result, { matched: 2, unmatched: [{ _id: 'UMaT', count: 1 }] });
  assert.deepEqual(aggregate.mock.calls[0].arguments[0][0], { $match: { school: null } });
});
