const test = require('node:test');
const assert = require('node:assert/strict');
const { Member } = require('../../models');
const memberExportService = require('../../services/member-export.service');

const schoolId = '507f1f77bcf86cd799439011';
const requestedSchoolId = '507f1f77bcf86cd799439012';

test('member export keeps date range and selected columns while forcing the supplied school scope', async () => {
  const member = {
    fullName: 'Ama "A" Mensah',
    email: 'ama@example.com',
    school: { name: 'UMaT (Tarkwa)' },
  };
  let filter;
  let projection;
  let populated;
  let sort;
  test.mock.method(Member, 'find', (query) => {
    filter = query;
    return {
      select: (fields) => {
        projection = fields;
        return {
          populate: (path, fieldsToPopulate) => {
            populated = [path, fieldsToPopulate];
            return {
              sort: (sortOrder) => {
                sort = sortOrder;
                return { lean: async () => [member] };
              },
            };
          },
        };
      },
    };
  });

  const csv = await memberExportService.exportMembers({
    school: requestedSchoolId,
    from: '2024-01-01',
    to: '2024-01-31',
    columns: 'fullName,email,school',
  }, schoolId);

  assert.deepEqual(filter, {
    school: schoolId,
    createdAt: {
      $gte: new Date('2024-01-01T00:00:00.000Z'),
      $lte: new Date('2024-01-31T23:59:59.999Z'),
    },
  });
  assert.equal(projection, 'fullName email school');
  assert.deepEqual(populated, ['school', 'name']);
  assert.deepEqual(sort, { createdAt: -1 });
  assert.equal(csv, '"Name","Email","School"\r\n"Ama ""A"" Mensah","ama@example.com","UMaT (Tarkwa)"');
});

test('member export validates date ranges and selected columns before querying', async () => {
  const find = test.mock.method(Member, 'find', async () => {
    throw new Error('Invalid export filters must not query members.');
  });

  await assert.rejects(memberExportService.exportMembers({
    from: '2024-02-01',
    to: '2024-01-01',
  }), { status: 400 });
  await assert.rejects(memberExportService.exportMembers({ from: '2024-02-31' }), { status: 400 });
  await assert.rejects(memberExportService.exportMembers({ columns: 'fullName,unknown' }), { status: 400 });
  assert.equal(find.mock.callCount(), 0);
});
