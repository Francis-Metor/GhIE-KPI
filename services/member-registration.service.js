const { HttpError } = require('../lib/http');
const mongoose = require('mongoose');

const REQUIRED = [
  ['fullName', 'Full name'],
  ['gender', 'Gender'],
  ['regionOfBirth', 'Region of birth'],
  ['email', 'Email'],
  ['phone', 'Active phone number'],
  ['whatsappPhone', 'WhatsApp phone number'],
  ['memberId', 'Student reference number'],
  ['yearOfAdmission', 'Year of admission'],
  ['certificationType', 'Certification type'],
  ['programmeOfStudy', 'Programme of study'],
  ['profileImageUrl', 'Profile photo'],
];

const cleanText = (value) => String(value ?? '').trim();

function prepareRegistration(input) {
  const memberId = cleanText(input.memberId);
  const data = {
    memberId,
    fullName: cleanText(input.fullName),
    gender: cleanText(input.gender).toLowerCase(),
    regionOfBirth: cleanText(input.regionOfBirth),
    email: cleanText(input.email).toLowerCase(),
    phone: cleanText(input.phone),
    whatsappPhone: cleanText(input.whatsappPhone),
    school: cleanText(input.school),
    yearOfAdmission: Number(input.yearOfAdmission),
    certificationType: cleanText(input.certificationType),
    programmeOfStudy: cleanText(input.programmeOfStudy),
    department: cleanText(input.programmeOfStudy),
    profileImageUrl: cleanText(input.profileImageUrl),
    memberType: 'non-executive',
    status: 'active',
  };

  if (!data.school || !mongoose.isObjectIdOrHexString(data.school)) {
    throw new HttpError(400, 'Please select a valid school');
  }
  for (const [field, label] of REQUIRED) {
    if (data[field] === '' || data[field] === null || data[field] === undefined || Number.isNaN(data[field])) {
      throw new HttpError(400, `${label} is required.`);
    }
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) throw new HttpError(400, 'Email is not valid.');
  if (data.yearOfAdmission < 1950 || data.yearOfAdmission > 2100) {
    throw new HttpError(400, 'Year of admission is not valid.');
  }
  if (!['BSC', 'Diploma', 'MPhil'].includes(data.certificationType)) {
    throw new HttpError(400, 'Certification type is not valid.');
  }
  if (!['male', 'female'].includes(data.gender)) {
    throw new HttpError(400, 'Gender is not valid.');
  }
  if (!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(data.profileImageUrl)) {
    throw new HttpError(400, 'Profile photo must be a JPEG, PNG or WebP image.');
  }
  if (data.profileImageUrl.length > 2800000) throw new HttpError(400, 'Profile photo must be smaller than 2 MB.');

  return data;
}

module.exports = { prepareRegistration };
