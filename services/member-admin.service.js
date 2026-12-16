const mongoose = require('mongoose');
const { Member, Institution, AuditLog, PointTransaction } = require('../models');
const { HttpError } = require('../lib/http');

const subAdminEditableFields = new Set(['name', 'email', 'gender', 'referenceNumber', 'department']);
const superAdminEditableFields = new Set([
  'memberId', 'fullName', 'school', 'department', 'email', 'phone', 'whatsappPhone',
  'gender', 'regionOfBirth', 'institution', 'yearOfAdmission', 'certificationType',
  'programmeOfStudy', 'profileImageUrl', 'memberType', 'status',
]);
const protectedFields = new Set(['points', 'role', 'paymentStatus']);

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function publicMember(member) {
  return {
    id: String(member._id),
    memberId: member.memberId,
    fullName: member.fullName,
    school: member.school?._id ? String(member.school._id) : member.school ? String(member.school) : '',
    schoolName: member.school?.name || '',
    department: member.department || '',
    email: member.email || '',
    phone: member.phone || '',
    whatsappPhone: member.whatsappPhone || '',
    gender: member.gender || '',
    regionOfBirth: member.regionOfBirth || '',
    institution: member.institution || '',
    yearOfAdmission: member.yearOfAdmission || '',
    certificationType: member.certificationType || '',
    programmeOfStudy: member.programmeOfStudy || '',
    profileImageUrl: member.profileImageUrl || '',
    memberType: member.memberType || 'executive',
    status: member.status,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
  };
}

async function listMembers(
  { search = '', status = '', page = 1, limit = 25 } = {},
  scopedSchool,
  subAdmin = false
) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 25));
  const query = {};
  if (scopedSchool) query.school = scopedSchool;
  if (status === 'active' || status === 'inactive') query.status = status;
  const trimmedSearch = String(search).trim();
  if (trimmedSearch) {
    const expression = new RegExp(escapeRegex(trimmedSearch), 'i');
    query.$or = [{ memberId: expression }, { fullName: expression }, { department: expression }, { email: expression }, { phone: expression }, { whatsappPhone: expression }, { institution: expression }, { regionOfBirth: expression }];
  }
  const memberFields = subAdmin
    ? 'memberId fullName email gender department profileImageUrl status createdAt'
    : 'memberId fullName school department email phone whatsappPhone gender regionOfBirth institution yearOfAdmission certificationType programmeOfStudy profileImageUrl memberType status createdAt updatedAt';
  let memberQuery = Member.find(query).select(memberFields);
  if (!subAdmin) memberQuery = memberQuery.populate('school', 'name');
  const [members, total] = await Promise.all([
    memberQuery.sort({ fullName: 1, memberId: 1 })
      .skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    Member.countDocuments(query),
  ]);
  if (subAdmin) {
    const totals = members.length
      ? await PointTransaction.totalsByMember({ member: { $in: members.map((member) => member._id) } })
      : [];
    const totalsByMember = new Map(totals.map((entry) => [String(entry._id), Number(entry.totalPoints || 0)]));
    return {
      members: members.map((member) => ({
        id: String(member._id),
        memberId: member.memberId,
        fullName: member.fullName,
        email: member.email || '',
        gender: member.gender || '',
        department: member.department || '',
        points: Number((totalsByMember.get(String(member._id)) || 0).toFixed(2)),
        profileImageUrl: member.profileImageUrl || '',
        createdAt: member.createdAt,
      })),
      pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) },
    };
  }
  return { members: members.map(publicMember), pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
}

async function updateMember(id, input, actor, scopedSchool) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Member not found.');
  const member = await Member.findById(id);
  if (!member) throw new HttpError(404, 'Member not found.');
  const subAdmin = actor?.adminRole === 'sub' || Boolean(scopedSchool);
  if (subAdmin && !scopedSchool) {
    throw new HttpError(403, 'This sub-admin is not assigned to a valid institution.');
  }
  if (subAdmin && String(member.school?._id || member.school) !== String(scopedSchool)) {
    throw new HttpError(403, 'You may only edit members assigned to your institution.');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Provide valid member fields to update.');
  }
  const suppliedFields = Object.keys(input);
  const forbidden = suppliedFields.filter((field) => protectedFields.has(field));
  if (forbidden.length) {
    throw new HttpError(400, `${forbidden.join(', ')} cannot be changed through this endpoint.`);
  }
  if (subAdmin && suppliedFields.some((field) => field === 'school' || field === 'institution')) {
    throw new HttpError(400, 'Institution reassignment cannot be changed through this endpoint.');
  }
  const editableFields = subAdmin ? subAdminEditableFields : superAdminEditableFields;
  const unsupported = suppliedFields.filter((field) => !editableFields.has(field));
  if (unsupported.length) {
    throw new HttpError(400, `Unsupported member field(s): ${unsupported.join(', ')}.`);
  }
  if (!suppliedFields.length) throw new HttpError(400, 'Provide at least one member field to update.');

  const before = publicMember(member);
  const changes = {};
  if (input.name !== undefined) {
    changes.fullName = typeof input.name === 'string' ? input.name.trim() : input.name;
  } else if (input.fullName !== undefined) {
    changes.fullName = typeof input.fullName === 'string' ? input.fullName.trim() : input.fullName;
  }
  if (input.referenceNumber !== undefined) {
    changes.memberId = typeof input.referenceNumber === 'string'
      ? input.referenceNumber.trim()
      : input.referenceNumber;
  } else if (input.memberId !== undefined) {
    changes.memberId = typeof input.memberId === 'string' ? input.memberId.trim() : input.memberId;
  }
  for (const field of [
    'email', 'gender', 'department', 'school', 'phone', 'whatsappPhone',
    'regionOfBirth', 'institution', 'yearOfAdmission', 'certificationType',
    'programmeOfStudy', 'profileImageUrl', 'memberType', 'status',
  ]) {
    if (input[field] !== undefined) {
      changes[field] = typeof input[field] === 'string' ? input[field].trim() : input[field];
    }
  }
  if (changes.school !== undefined) {
    if (!mongoose.isObjectIdOrHexString(changes.school)) {
      throw new HttpError(400, 'Institution selection is not valid.');
    }
    const institution = await Institution.exists({ _id: changes.school });
    if (!institution) throw new HttpError(400, 'The selected institution does not exist.');
  }
  if (changes.yearOfAdmission === '') changes.yearOfAdmission = undefined;
  if (changes.yearOfAdmission !== undefined) {
    const year = Number(changes.yearOfAdmission);
    if (!Number.isInteger(year) || year < 1950 || year > 2100) {
      throw new HttpError(400, 'Year of admission is not valid.');
    }
    changes.yearOfAdmission = year;
  }
  if (changes.gender !== undefined && !['male', 'female'].includes(changes.gender)) {
    throw new HttpError(400, 'Gender is not valid.');
  }
  if (changes.certificationType !== undefined &&
      changes.certificationType && !['BSC', 'Diploma', 'MPhil'].includes(changes.certificationType)) {
    throw new HttpError(400, 'Certification type is not valid.');
  }
  if (changes.profileImageUrl && changes.profileImageUrl.startsWith('data:image/') &&
      changes.profileImageUrl.length > 2800000) {
    throw new HttpError(400, 'Profile photo must be smaller than 2 MB.');
  }
  if (changes.programmeOfStudy !== undefined) changes.department = changes.programmeOfStudy;
  Object.assign(member, changes);
  if (member.status === 'inactive' && before.status !== 'inactive') member.deactivatedAt = new Date();
  if (member.status === 'active' && before.status !== 'active') member.deactivatedAt = null;
  try {
    await member.save();
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'That member ID is already in use.');
    if (error?.name === 'ValidationError') throw new HttpError(400, Object.values(error.errors).map((item) => item.message).join(' '));
    throw error;
  }
  const after = publicMember(member);
  await AuditLog.create({
    actor: actor._id, actorRole: 'admin', action: 'member.update', targetType: 'Member', targetId: member._id,
    summary: `Member ${member.memberId} updated`, before, after,
  });
  return after;
}

module.exports = { listMembers, updateMember };
