const { Member } = require('../models');
const { HttpError } = require('../lib/http');

const EXPORT_COLUMNS = {
  memberId: { label: 'Reference number', select: 'memberId', value: (member) => member.memberId },
  fullName: { label: 'Name', select: 'fullName', value: (member) => member.fullName },
  email: { label: 'Email', select: 'email', value: (member) => member.email },
  phone: { label: 'Phone', select: 'phone', value: (member) => member.phone },
  whatsappPhone: { label: 'WhatsApp phone', select: 'whatsappPhone', value: (member) => member.whatsappPhone },
  school: { label: 'School', select: 'school', value: (member) => member.school?.name },
  department: { label: 'Department', select: 'department', value: (member) => member.department },
  gender: { label: 'Gender', select: 'gender', value: (member) => member.gender },
  regionOfBirth: { label: 'Region of birth', select: 'regionOfBirth', value: (member) => member.regionOfBirth },
  institution: { label: 'Institution', select: 'institution', value: (member) => member.institution },
  yearOfAdmission: { label: 'Year of admission', select: 'yearOfAdmission', value: (member) => member.yearOfAdmission },
  certificationType: { label: 'Certification type', select: 'certificationType', value: (member) => member.certificationType },
  programmeOfStudy: { label: 'Programme of study', select: 'programmeOfStudy', value: (member) => member.programmeOfStudy },
  memberType: { label: 'Member type', select: 'memberType', value: (member) => member.memberType },
  status: { label: 'Status', select: 'status', value: (member) => member.status },
  createdAt: { label: 'Registration date', select: 'createdAt', value: (member) => member.createdAt?.toISOString() },
  updatedAt: { label: 'Last updated', select: 'updatedAt', value: (member) => member.updatedAt?.toISOString() },
  profileImageUrl: { label: 'Photo', select: 'profileImageUrl', value: (member) => member.profileImageUrl },
};

function dateBound(value, endOfDay) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'Dates must use YYYY-MM-DD format.');
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'Invalid date filter.');
  }
  return endOfDay ? new Date(date.getTime() + 86400000 - 1) : date;
}

function selectedColumns(value) {
  if (value === undefined) return Object.keys(EXPORT_COLUMNS);
  const requested = (Array.isArray(value) ? value : String(value).split(','))
    .map((column) => String(column).trim())
    .filter(Boolean);
  if (!requested.length || requested.some((column) => !Object.prototype.hasOwnProperty.call(EXPORT_COLUMNS, column))) {
    throw new HttpError(400, 'Select one or more valid member columns.');
  }
  return [...new Set(requested)];
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

async function exportMembers(query = {}, scopedSchool) {
  const from = dateBound(query.from, false);
  const to = dateBound(query.to, true);
  if (from && to && from > to) throw new HttpError(400, 'The start date must be before the end date.');

  const columns = selectedColumns(query.columns);
  const filter = {};
  if (scopedSchool) filter.school = scopedSchool;
  if (from || to) {
    filter.createdAt = {};
    if (from) filter.createdAt.$gte = from;
    if (to) filter.createdAt.$lte = to;
  }

  const select = [...new Set(columns.map((column) => EXPORT_COLUMNS[column].select))].join(' ');
  let memberQuery = Member.find(filter).select(select);
  if (columns.includes('school')) memberQuery = memberQuery.populate('school', 'name');
  const members = await memberQuery.sort({ createdAt: -1 }).lean();
  const headers = columns.map((column) => EXPORT_COLUMNS[column].label);
  const rows = members.map((member) => columns.map((column) => csvCell(EXPORT_COLUMNS[column].value(member))));
  return [headers.map(csvCell).join(','), ...rows.map((row) => row.join(','))].join('\r\n');
}

module.exports = { exportMembers };
