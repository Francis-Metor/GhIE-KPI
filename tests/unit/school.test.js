const test = require('node:test');
const assert = require('node:assert/strict');
const { Institution } = require('../../models');
const schoolService = require('../../services/school.service');

const schoolId = '507f1f77bcf86cd799439011';

test('listSchools hides inactive schools unless explicitly requested', async () => {
  const calls = [];
  test.mock.method(Institution, 'find', (filter) => {
    calls.push(filter);
    return {
      sort: (order) => {
        assert.deepEqual(order, { name: 1 });
        return { lean: async () => [] };
      },
    };
  });

  await schoolService.listSchools();
  await schoolService.listSchools('false');
  await schoolService.listSchools('true');

  assert.deepEqual(calls, [{ active: true }, { active: true }, {}]);
});

test('createSchool trims names and rejects missing or unexpected fields', async () => {
  const create = test.mock.method(Institution, 'create', async (input) => input);

  assert.deepEqual(await schoolService.createSchool({ name: '  UMaT  ' }), { name: 'UMaT' });
  assert.deepEqual(create.mock.calls[0].arguments[0], { name: 'UMaT' });
  await assert.rejects(schoolService.createSchool({ name: '  ' }), { status: 400 });
  await assert.rejects(schoolService.createSchool({ name: 'UMaT', active: false }), { status: 400 });
  await assert.rejects(schoolService.createSchool({ name: 'UMaT', accountName: 'Typed name' }), { status: 400 });
  await assert.rejects(schoolService.createSchool(null), { status: 400 });
  assert.equal(create.mock.calls.length, 1);
});

test('updateSchool validates patch fields and applies only allowed changes', async () => {
  const findByIdAndUpdate = test.mock.method(Institution, 'findByIdAndUpdate', async (id, update, options) => ({
    _id: id,
    ...update.$set,
    options,
  }));

  await assert.rejects(schoolService.updateSchool('invalid-id', { name: 'UMaT' }), { status: 404 });
  await assert.rejects(schoolService.updateSchool(schoolId, {}), { status: 400 });
  await assert.rejects(schoolService.updateSchool(schoolId, { active: 'false' }), { status: 400 });
  await assert.rejects(schoolService.updateSchool(schoolId, { name: '  ' }), { status: 400 });
  await assert.rejects(schoolService.updateSchool(schoolId, { createdAt: new Date() }), { status: 400 });
  await assert.rejects(schoolService.updateSchool(schoolId, { accountName: 'Typed name' }), { status: 400 });
  assert.equal(findByIdAndUpdate.mock.calls.length, 0);

  const updated = await schoolService.updateSchool(schoolId, { name: '  UMaT  ', active: false });
  assert.equal(updated.name, 'UMaT');
  assert.equal(updated.active, false);
  assert.deepEqual(findByIdAndUpdate.mock.calls[0].arguments, [
    schoolId,
    { $set: { name: 'UMaT', active: false } },
    { new: true, runValidators: true },
  ]);
});

test('deactivateSchool soft-deletes by setting active false', async () => {
  const findByIdAndUpdate = test.mock.method(Institution, 'findByIdAndUpdate', async (id, update, options) => ({
    _id: id,
    active: update.$set.active,
    options,
  }));
  const deleteOne = test.mock.method(Institution, 'deleteOne', async () => {
    throw new Error('deactivateSchool must not delete documents');
  });
  const deleteMany = test.mock.method(Institution, 'deleteMany', async () => {
    throw new Error('deactivateSchool must not delete documents');
  });

  const deactivated = await schoolService.deactivateSchool(schoolId);
  assert.equal(deactivated.active, false);
  assert.deepEqual(findByIdAndUpdate.mock.calls[0].arguments, [
    schoolId,
    { $set: { active: false } },
    { new: true, runValidators: true },
  ]);
  assert.equal(deleteOne.mock.calls.length, 0);
  assert.equal(deleteMany.mock.calls.length, 0);

  await assert.rejects(schoolService.deactivateSchool('invalid-id'), { status: 404 });
  assert.equal(findByIdAndUpdate.mock.calls.length, 1);
});
