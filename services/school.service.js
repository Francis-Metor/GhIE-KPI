const mongoose = require('mongoose');
const { Institution } = require('../models');
const { HttpError } = require('../lib/http');

function schoolName(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, 'School name is required.');
  }
  return value.trim();
}

function inputObject(input, message) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, message);
  }
}

async function listSchools(includeInactive) {
  const filter = includeInactive === 'true' ? {} : { active: true };
  return Institution.find(filter).sort({ name: 1 }).lean();
}

async function createSchool(input = {}) {
  inputObject(input, 'Provide a school name.');
  const keys = Object.keys(input);
  if (keys.some((key) => key !== 'name')) {
    throw new HttpError(400, 'Only the school name can be provided when creating a school.');
  }
  return Institution.create({ name: schoolName(input.name) });
}

async function updateSchool(id, input = {}) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'School not found.');
  inputObject(input, 'Provide a school name or active status to update.');
  const keys = Object.keys(input);
  if (!keys.length || keys.some((key) => !['name', 'active'].includes(key))) {
    throw new HttpError(400, 'Provide a school name or active status to update.');
  }

  const changes = {};
  if (input.name !== undefined) changes.name = schoolName(input.name);
  if (input.active !== undefined) {
    if (typeof input.active !== 'boolean') throw new HttpError(400, 'School active status must be true or false.');
    changes.active = input.active;
  }

  const school = await Institution.findByIdAndUpdate(id, { $set: changes }, {
    new: true,
    runValidators: true,
  });
  if (!school) throw new HttpError(404, 'School not found.');
  return school;
}

async function deactivateSchool(id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'School not found.');
  const school = await Institution.findByIdAndUpdate(id, { $set: { active: false } }, {
    new: true,
    runValidators: true,
  });
  if (!school) throw new HttpError(404, 'School not found.');
  return school;
}

module.exports = { listSchools, createSchool, updateSchool, deactivateSchool };
