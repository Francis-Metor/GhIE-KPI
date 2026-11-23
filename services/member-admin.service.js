const mongoose = require('mongoose');
const { Member, AuditLog } = require('../models');
const { HttpError } = require('../lib/http');

const editableFields = ['memberId', 'fullName', 'department', 'email', 'phone', 'whatsappPhone', 'gender', 'regionOfBirth', 'institution', 'yearOfAdmission', 'certificationType', 'programmeOfStudy', 'profileImageUrl', 'memberType', 'status'];

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function publicMember(member) {
  return {
    id: String(member._id),
    memberId: member.memberId,
    fullName: member.fullName,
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

async function listMembers({ search = '', status = '', page = 1, limit = 25 } = {}) {
  const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 25));
  const query = {};
  if (status === 'active' || status === 'inactive') query.status = status;
  const trimmedSearch = String(search).trim();
  if (trimmedSearch) {
    const expression = new RegExp(escapeRegex(trimmedSearch), 'i');
    query.$or = [{ memberId: expression }, { fullName: expression }, { department: expression }, { email: expression }, { phone: expression }, { whatsappPhone: expression }, { institution: expression }, { regionOfBirth: expression }];
  }
  const [members, total] = await Promise.all([
    Member.find(query).select('memberId fullName department email phone whatsappPhone gender regionOfBirth institution yearOfAdmission certificationType programmeOfStudy profileImageUrl memberType status createdAt updatedAt')
      .sort({ fullName: 1, memberId: 1 }).skip((safePage - 1) * safeLimit).limit(safeLimit).lean(),
    Member.countDocuments(query),
  ]);
  return { members: members.map(publicMember), pagination: { page: safePage, limit: safeLimit, total, pages: Math.ceil(total / safeLimit) } };
}

async function updateMember(id, input, actor) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Member not found.');
  const member = await Member.findById(id);
  if (!member) throw new HttpError(404, 'Member not found.');
  const before = publicMember(member);
  const changes = {};
  for (const field of editableFields) {
    if (input[field] !== undefined) changes[field] = typeof input[field] === 'string' ? input[field].trim() : input[field];
  }
  if (!Object.keys(changes).length) throw new HttpError(400, 'Provide at least one member field to update.');
  if (changes.yearOfAdmission !== undefined) {
    const year = Number(changes.yearOfAdmission);
    if (!Number.isInteger(year) || year < 1950 || year > 2100) throw new HttpError(400, 'Year of admission is not valid.');
    changes.yearOfAdmission = year;
  }
  if (changes.gender !== undefined && changes.gender && !['male', 'female', 'other', 'prefer-not-to-say'].includes(changes.gender)) {
    throw new HttpError(400, 'Gender is not valid.');
  }
  if (changes.certificationType !== undefined && changes.certificationType && !['BSC', 'Diploma', 'MPhil'].includes(changes.certificationType)) {
    throw new HttpError(400, 'Certification type is not valid.');
  }
  if (changes.profileImageUrl && changes.profileImageUrl.startsWith('data:image/') && changes.profileImageUrl.length > 2800000) {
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
