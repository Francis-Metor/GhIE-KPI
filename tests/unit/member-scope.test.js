const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AttendanceRecord,
  AuditLog,
  Category,
  Institution,
  Member,
  PointTransaction,
} = require('../../models');
const memberAdminService = require('../../services/member-admin.service');
const analyticsService = require('../../services/analytics.service');
const adminReportService = require('../../services/admin-report.service');

const schoolId = '507f1f77bcf86cd799439011';
const requestedSchoolId = '507f1f77bcf86cd799439012';
const memberId = '507f1f77bcf86cd799439013';

test('member list query is scoped by the trusted school, overriding a requested school', async () => {
  const filters = [];
  test.mock.method(Member, 'find', (filter) => {
    filters.push(filter);
    return {
      select: () => ({
        populate: () => ({
          sort: () => ({
            skip: () => ({
              limit: () => ({ lean: async () => [] }),
            }),
          }),
        }),
      }),
    };
  });
  test.mock.method(Member, 'countDocuments', async (filter) => {
    filters.push(filter);
    return 0;
  });

  await memberAdminService.listMembers({ school: requestedSchoolId }, schoolId);
  assert.equal(filters.length, 2);
  assert.deepEqual(filters[0], { school: schoolId });
  assert.deepEqual(filters[1], { school: schoolId });
});

test('sub-admin member results expose only dashboard fields and current-page point totals', async () => {
  const registeredAt = new Date('2024-01-02T03:04:05.000Z');
  const member = {
    _id: memberId,
    memberId: 'ST-001',
    fullName: 'Ama Mensah',
    email: 'ama@example.com',
    gender: 'female',
    department: 'Engineering',
    profileImageUrl: 'https://example.com/photo.jpg',
    createdAt: registeredAt,
    phone: '0240000000',
  };
  let memberFilter;
  let projection;
  test.mock.method(Member, 'find', (filter) => {
    memberFilter = filter;
    return {
      select: (fields) => {
        projection = fields;
        return {
          sort: () => ({
            skip: () => ({
              limit: () => ({ lean: async () => [member] }),
            }),
          }),
        };
      },
    };
  });
  test.mock.method(Member, 'countDocuments', async () => 1);
  const totalsByMember = test.mock.method(PointTransaction, 'totalsByMember', async (filter) => {
    assert.deepEqual(filter, { member: { $in: [memberId] } });
    return [{ _id: memberId, totalPoints: 12.5 }];
  });

  const result = await memberAdminService.listMembers({
    page: '2', limit: '10', search: 'Ama',
  }, schoolId, true);

  assert.deepEqual(memberFilter, {
    school: schoolId,
    $or: [
      { memberId: /Ama/i },
      { fullName: /Ama/i },
      { department: /Ama/i },
      { email: /Ama/i },
      { phone: /Ama/i },
      { whatsappPhone: /Ama/i },
      { institution: /Ama/i },
      { regionOfBirth: /Ama/i },
    ],
  });
  assert.equal(projection, 'memberId fullName email gender department profileImageUrl status createdAt');
  assert.equal(totalsByMember.mock.callCount(), 1);
  assert.deepEqual(result, {
    members: [{
      id: memberId,
      memberId: 'ST-001',
      fullName: 'Ama Mensah',
      email: 'ama@example.com',
      gender: 'female',
      department: 'Engineering',
      points: 12.5,
      profileImageUrl: 'https://example.com/photo.jpg',
      createdAt: registeredAt,
    }],
    pagination: { page: 2, limit: 10, total: 1, pages: 1 },
  });
});

test('sub-admin member edits cannot target another school', async () => {
  const save = test.mock.fn(async () => {});
  test.mock.method(Member, 'findById', async () => ({
    _id: memberId,
    school: requestedSchoolId,
    status: 'active',
    save,
  }));
  await assert.rejects(
    memberAdminService.updateMember(memberId, { name: 'Changed' }, { _id: 'admin-1' }, schoolId),
    { status: 403, message: 'You may only edit members assigned to your institution.' }
  );
  assert.equal(save.mock.callCount(), 0);
});

test('member edits accept only the explicit profile allowlist', async () => {
  const save = test.mock.fn(async () => {});
  const member = {
    _id: memberId,
    memberId: 'ST-001',
    fullName: 'Ama Mensah',
    school: schoolId,
    department: 'Engineering',
    email: 'ama@example.com',
    gender: 'female',
    status: 'active',
    save,
  };
  test.mock.method(Member, 'findById', async () => member);
  test.mock.method(AuditLog, 'create', async () => {});

  const updated = await memberAdminService.updateMember(memberId, {
    name: ' Ama New ',
    email: ' ama.new@example.com ',
    gender: 'male',
    referenceNumber: ' ST-002 ',
    department: ' Civil ',
  }, { _id: 'admin-1', adminRole: 'sub' }, schoolId);
  assert.equal(member.fullName, 'Ama New');
  assert.equal(member.email, 'ama.new@example.com');
  assert.equal(member.gender, 'male');
  assert.equal(member.memberId, 'ST-002');
  assert.equal(member.department, 'Civil');
  assert.equal(updated.fullName, 'Ama New');
  assert.equal(save.mock.callCount(), 1);
});

test('member edits explicitly reject protected fields', async () => {
  test.mock.method(Member, 'findById', async () => ({
    _id: memberId,
    school: schoolId,
    status: 'active',
    save: test.mock.fn(async () => {}),
  }));
  for (const field of ['points', 'role', 'institution', 'school', 'paymentStatus']) {
    const message = field === 'institution' || field === 'school'
      ? 'Institution reassignment cannot be changed through this endpoint.'
      : `${field} cannot be changed through this endpoint.`;
    await assert.rejects(
      memberAdminService.updateMember(
        memberId,
        { [field]: 'changed' },
        { _id: 'admin-1', adminRole: 'sub' },
        schoolId
      ),
      { status: 400, message }
    );
  }
});

test('super-admin edits retain broad member fields including institution reassignment', async () => {
  const save = test.mock.fn(async () => {});
  const member = {
    _id: memberId,
    memberId: 'ST-001',
    fullName: 'Ama Mensah',
    school: schoolId,
    department: 'Engineering',
    email: 'ama@example.com',
    gender: 'female',
    status: 'active',
    save,
  };
  test.mock.method(Member, 'findById', async () => member);
  const institutionExists = test.mock.method(Institution, 'exists', async ({ _id }) => ({ _id }));
  test.mock.method(AuditLog, 'create', async () => {});

  await memberAdminService.updateMember(memberId, {
    memberId: 'ST-002',
    fullName: 'New Name',
    school: requestedSchoolId,
    department: 'Civil Engineering',
    email: 'new@example.com',
    phone: '0240000000',
    whatsappPhone: '0240000001',
    gender: 'male',
    regionOfBirth: 'Ashanti',
    institution: 'Legacy institution text',
    yearOfAdmission: '2024',
    certificationType: 'BSC',
    programmeOfStudy: 'Civil',
    profileImageUrl: 'https://example.com/photo.jpg',
    memberType: 'non-executive',
    status: 'inactive',
  }, { _id: 'admin-1', adminRole: 'super' });

  assert.equal(institutionExists.mock.callCount(), 1);
  assert.equal(member.school, requestedSchoolId);
  assert.equal(member.memberId, 'ST-002');
  assert.equal(member.fullName, 'New Name');
  assert.equal(member.institution, 'Legacy institution text');
  assert.equal(member.yearOfAdmission, 2024);
  assert.equal(member.department, 'Civil');
  assert.equal(member.deactivatedAt instanceof Date, true);
  assert.equal(save.mock.callCount(), 1);
});

test('analytics report queries only members in the trusted school', async () => {
  let memberFilter;
  test.mock.method(Member, 'find', (filter) => {
    memberFilter = filter;
    return { select: () => ({ sort: () => ({ lean: async () => [] }) }) };
  });
  test.mock.method(Category, 'find', () => ({
    select: () => ({ sort: () => ({ lean: async () => [] }) }),
  }));

  await analyticsService.report({ status: 'all', school: requestedSchoolId }, schoolId);
  assert.deepEqual(memberFilter, { school: schoolId });
});

test('attendance and scoring report queries are scoped to members in the trusted school', async () => {
  const memberFilters = [];
  let attendanceFilter;
  let scoringFilter;
  test.mock.method(Member, 'find', (filter) => {
    memberFilters.push(filter);
    return {
      select: () => ({ lean: async () => [{ _id: memberId }] }),
    };
  });
  test.mock.method(AttendanceRecord, 'find', (filter) => {
    attendanceFilter = filter;
    return {
      populate: () => ({
        populate: () => ({
          sort: () => ({ limit: () => ({ lean: async () => [] }) }),
        }),
      }),
    };
  });
  test.mock.method(PointTransaction, 'find', (filter) => {
    scoringFilter = filter;
    return {
      populate: () => ({
        populate: () => ({
          sort: () => ({ limit: () => ({ lean: async () => [] }) }),
        }),
      }),
    };
  });

  await adminReportService.attendance({}, schoolId);
  await adminReportService.scoring({}, schoolId);
  assert.deepEqual(memberFilters, [
    { school: schoolId },
    { status: 'active', school: schoolId },
  ]);
  assert.deepEqual(attendanceFilter, { member: { $in: [memberId] } });
  assert.deepEqual(scoringFilter, { member: { $in: [memberId] } });
});
