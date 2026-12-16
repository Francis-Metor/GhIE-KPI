const test = require('node:test');
const assert = require('node:assert/strict');
const { AuditLog, Institution, User } = require('../../models');
const { verifySecret } = require('../../lib/auth/password');
const adminService = require('../../services/admin.service');

const schoolId = '507f1f77bcf86cd799439011';
const subAdminId = '507f1f77bcf86cd799439012';
const actor = { _id: '507f1f77bcf86cd799439013' };

test('createSubAdmin hashes either accepted credential and requires an active school', async () => {
  test.mock.method(Institution, 'exists', async () => ({ _id: schoolId }));
  test.mock.method(User, 'exists', async () => null);
  const create = test.mock.method(User, 'create', async (input) => ({ _id: subAdminId, ...input }));
  test.mock.method(AuditLog, 'create', async () => ({}));

  const user = await adminService.createSubAdmin({
    email: ' Sub@Example.com ',
    password: 'secret123',
    assignedSchool: schoolId,
  }, actor);
  const stored = create.mock.calls[0].arguments[0];
  assert.equal(user.email, 'sub@example.com');
  assert.equal(stored.role, 'admin');
  assert.equal(stored.adminRole, 'sub');
  assert.equal(stored.assignedSchool, schoolId);
  assert.equal(await verifySecret('secret123', stored.passwordHash), true);
  assert.equal(Object.hasOwn(stored, 'password'), false);

  await assert.rejects(adminService.createSubAdmin({
    email: 'other@example.com',
    reference: 'ABC123',
    password: 'secret123',
    assignedSchool: schoolId,
  }), { status: 400 });
});

test('createSubAdmin rejects inactive or missing schools', async () => {
  test.mock.method(Institution, 'exists', async () => null);
  test.mock.method(User, 'exists', async () => null);
  const create = test.mock.method(User, 'create', async (input) => input);

  await assert.rejects(adminService.createSubAdmin({
    email: 'sub@example.com', reference: 'ABC123', assignedSchool: schoolId,
  }), { status: 400, message: 'Please select a valid school.' });
  assert.equal(create.mock.callCount(), 0);
});

test('listSubAdmins populates the assigned school', async () => {
  const calls = [];
  test.mock.method(User, 'find', (filter) => {
    calls.push(filter);
    return {
      sort: (sort) => {
        assert.deepEqual(sort, { createdAt: 1 });
        return {
          select: (selection) => {
            assert.match(selection, /assignedSchool/);
            return {
              populate: (path, fields) => {
                assert.equal(path, 'assignedSchool');
                assert.equal(fields, 'name active');
                return { lean: async () => [] };
              },
            };
          },
        };
      },
    };
  });

  assert.deepEqual(await adminService.listSubAdmins(), []);
  assert.deepEqual(calls, [{ role: 'admin', adminRole: 'sub' }]);
});

test('updateSubAdmin validates school reassignment and deactivates the account', async () => {
  const user = {
    _id: subAdminId,
    role: 'admin',
    adminRole: 'sub',
    email: 'sub@example.com',
    status: 'active',
    assignedSchool: schoolId,
    save: async () => {},
  };
  test.mock.method(User, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: subAdminId, role: 'admin', adminRole: 'sub' });
    return user;
  });
  test.mock.method(Institution, 'exists', async () => ({ _id: schoolId }));
  test.mock.method(AuditLog, 'create', async () => ({}));

  const updated = await adminService.updateSubAdmin(subAdminId, {
    assignedSchool: schoolId,
    status: 'disabled',
  }, actor);
  assert.equal(updated.status, 'disabled');
  assert.equal(updated.assignedSchool, schoolId);
  await assert.rejects(adminService.updateSubAdmin(subAdminId, { status: 'invalid' }), { status: 400 });
});

test('deleteSubAdmin only deletes a sub-admin account', async () => {
  const user = {
    _id: subAdminId,
    role: 'admin',
    adminRole: 'sub',
    email: 'sub@example.com',
    deleteOne: async () => { user.deleted = true; },
  };
  test.mock.method(User, 'findOne', async () => user);
  test.mock.method(AuditLog, 'create', async () => ({}));

  await adminService.deleteSubAdmin(subAdminId, actor);
  assert.equal(user.deleted, true);
});
