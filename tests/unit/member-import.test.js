const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { HttpError } = require('../../lib/http');
const { AuditLog, ImportHistory, Member, Institution } = require('../../models');
const {
  MEMBER_COLUMNS, MAX_ROWS, templateBuffer, parseUpload, importMembers,
} = require('../../lib/imports/memberImport');

test('member template contains the supported Excel headings', () => {
  const workbook = XLSX.read(templateBuffer(), { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const headings = XLSX.utils.sheet_to_json(sheet, { header: 1 })[0];
  assert.deepEqual(headings, MEMBER_COLUMNS.map((column) => column.label));
});

test('member import rejects a workbook with missing required headings', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([['Email'], ['member@example.com']]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Members');
  const data = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });

  await assert.rejects(
    () => importMembers({ data, fileName: 'members.xlsx', actor: { _id: 'admin-id' } }),
    (error) => error instanceof HttpError && error.status === 400 && /Member ID, Full Name/.test(error.message),
  );
});

test('member import rejects workbooks with extra sheets before row parsing', async () => {
  const sheet = XLSX.utils.aoa_to_sheet([['Member ID', 'Full Name'], ['A-1', 'A Member']]);
  const second = XLSX.utils.aoa_to_sheet([['unexpected']]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Members');
  XLSX.utils.book_append_sheet(workbook, second, 'Unexpected');
  const data = XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });

  await assert.rejects(
    () => importMembers({ data, fileName: 'members.xlsx', actor: { _id: 'admin-id' } }),
    (error) => error instanceof HttpError && error.status === 400 && /only one worksheet/.test(error.message),
  );
});

function workbookData(rows) {
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, 'Members');
  return XLSX.write(workbook, { type: 'base64', bookType: 'xlsx' });
}

test('member import allows up to three extra columns', () => {
  const data = workbookData([
    ['Member ID', 'Full Name', 'Gender', 'Extra 1', 'Extra 2', 'Extra 3'],
    ['A-1', 'A Member', 'female', 'one', 'two', 'three'],
  ]);

  const parsed = parseUpload(data, 'members.xlsx');
  assert.equal(parsed.columns.filter((column) => !column).length, 3);
});

test('member import rejects more than three extra columns', async () => {
  const data = workbookData([
    ['Member ID', 'Full Name', 'Gender', 'Extra 1', 'Extra 2', 'Extra 3', 'Extra 4'],
    ['A-1', 'A Member', 'female', 'one', 'two', 'three', 'four'],
  ]);

  await assert.rejects(
    () => importMembers({ data, fileName: 'members.xlsx', actor: { _id: 'admin-id' } }),
    (error) => error instanceof HttpError && error.status === 400 && /more than 3 extra columns/.test(error.message),
  );
});

test('member import rejects more than 400 member rows', async () => {
  const rows = [['Member ID', 'Full Name', 'Gender']];
  for (let index = 1; index <= MAX_ROWS + 1; index += 1) rows.push([`A-${index}`, `Member ${index}`, 'female']);

  await assert.rejects(
    () => importMembers({ data: workbookData(rows), fileName: 'members.xlsx', actor: { _id: 'admin-id' } }),
    (error) => error instanceof HttpError && error.status === 400 && /400 member rows/.test(error.message),
  );
});

test('member import resolves an exact School name or Institution match to its reference', async (t) => {
  const tarkwaId = '507f1f77bcf86cd799439011';
  const essikadoId = '507f1f77bcf86cd799439012';
  t.mock.method(Institution, 'find', () => ({
    select() { return this; },
    lean: async () => [
      { _id: tarkwaId, name: 'UMaT (Tarkwa)' },
      { _id: essikadoId, name: 'UMaT (Essikado)' },
    ],
  }));
  const bulkWrite = t.mock.method(Member, 'bulkWrite', async () => ({ upsertedCount: 2 }));
  t.mock.method(ImportHistory, 'create', async () => ({ _id: 'import-1' }));
  t.mock.method(AuditLog, 'create', async () => ({}));

  const data = workbookData([
    ['Member ID', 'Full Name', 'Gender', 'School', 'Institution'],
    ['M-1', 'Ama Mensah', 'female', 'UMaT (Tarkwa)', 'Tarkwa campus'],
    ['M-2', 'Kofi Mensah', 'male', '', 'UMaT (Essikado)'],
  ]);
  await importMembers({ data, fileName: 'members.xlsx', actor: { _id: 'admin-id' } });

  const operations = bulkWrite.mock.calls[0].arguments[0];
  assert.equal(String(operations[0].updateOne.update.$set.school), tarkwaId);
  assert.equal(String(operations[1].updateOne.update.$set.school), essikadoId);
});

test('member import reports institution values that do not exactly match a School', async (t) => {
  t.mock.method(Institution, 'find', () => ({
    select() { return this; },
    lean: async () => [{ _id: '507f1f77bcf86cd799439011', name: 'UMaT (Tarkwa)' }],
  }));
  const bulkWrite = t.mock.method(Member, 'bulkWrite', async () => ({ upsertedCount: 0 }));
  const data = workbookData([
    ['Member ID', 'Full Name', 'Gender', 'Institution'],
    ['M-1', 'Ama Mensah', 'female', 'UMaT'],
  ]);

  await assert.rejects(
    importMembers({ data, fileName: 'members.xlsx', actor: { _id: 'admin-id' } }),
    (error) => error instanceof HttpError && error.details[0].field === 'School',
  );
  assert.equal(bulkWrite.mock.callCount(), 0);
});
