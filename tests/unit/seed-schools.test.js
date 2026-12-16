const test = require('node:test');
const assert = require('node:assert/strict');
const { Institution } = require('../../models');
const { DEFAULT_SCHOOLS, seedDefaultSchools } = require('../../scripts/seed-schools');

test('default school seed is idempotent and preserves existing school fields', async () => {
  const calls = [];
  test.mock.method(Institution, 'updateOne', async (...args) => {
    calls.push(args);
    return { upsertedCount: 0 };
  });

  await seedDefaultSchools();

  assert.deepEqual(DEFAULT_SCHOOLS, ['UMaT (Tarkwa)', 'UMaT (Essikado)']);
  assert.deepEqual(calls, DEFAULT_SCHOOLS.map((name) => [
    { name },
    { $setOnInsert: { name, active: true } },
    { upsert: true },
  ]));
});
