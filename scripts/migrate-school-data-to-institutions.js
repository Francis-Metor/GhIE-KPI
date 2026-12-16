const { connectDB, disconnectDB } = require('../lib/db/connect');
const {
  FeeSettings,
  Institution,
  Member,
  RegistrationApplication,
  School,
  User,
} = require('../models');

const EXPECTED_MEMBER_COUNT = 52;
const EXPECTED_UBIDS_MEMBER_ID = 'test1';
const EXPECTED_UBIDS_NAME = 'UBIDS';
const TARKWA_NAME = 'UMaT (Tarkwa)';

function isUbidsMember(member) {
  return typeof member.institution === 'string' && /ubids/i.test(member.institution);
}

function validateApprovedPreview(members) {
  const ubidsMembers = members.filter(isUbidsMember);
  if (
    members.length !== EXPECTED_MEMBER_COUNT ||
    ubidsMembers.length !== 1 ||
    ubidsMembers[0].memberId !== EXPECTED_UBIDS_MEMBER_ID ||
    ubidsMembers[0].institution !== EXPECTED_UBIDS_NAME
  ) {
    throw new Error('Member data no longer matches the confirmed 52-member assignment preview.');
  }
}

function validateInstitutionNames(institutions) {
  const seen = new Set();
  for (const institution of institutions) {
    if (seen.has(institution.name)) {
      throw new Error(`Duplicate institution name found: ${institution.name}`);
    }
    seen.add(institution.name);
  }
}

function validateLegacySchoolNames(schools) {
  const seen = new Set();
  for (const school of schools) {
    if (seen.has(school.name)) {
      throw new Error(`Duplicate legacy School name found: ${school.name}`);
    }
    seen.add(school.name);
  }
}

async function assertExistingReferencesCanBeCopied(legacySchoolIds, institutionIds) {
  const knownIds = new Set([...legacySchoolIds, ...institutionIds]);
  const [assignedSchools, feeSchools, applicationSchools] = await Promise.all([
    User.distinct('assignedSchool', { assignedSchool: { $ne: null } }),
    FeeSettings.distinct('school', {}),
    RegistrationApplication.distinct('registrationData.school', {
      'registrationData.school': { $ne: null },
    }),
  ]);
  const danglingIds = [...assignedSchools, ...feeSchools, ...applicationSchools]
    .filter((id) => !knownIds.has(String(id)));
  if (danglingIds.length) {
    throw new Error(`Found ${danglingIds.length} existing school references without a School document; migration stopped.`);
  }
}

async function prepareMigrationPlan() {
  const [members, legacySchools, existingInstitutions] = await Promise.all([
    Member.find({}).select('_id memberId institution').lean(),
    School.find({}).select('_id name active createdAt').lean(),
    Institution.find({}).select('_id name active createdAt').lean(),
  ]);
  validateApprovedPreview(members);
  validateInstitutionNames(existingInstitutions);
  validateLegacySchoolNames(legacySchools);

  const existingById = new Map(existingInstitutions.map((item) => [String(item._id), item]));
  const existingByName = new Map(existingInstitutions.map((item) => [item.name, item]));
  for (const school of legacySchools) {
    const sameId = existingById.get(String(school._id));
    const sameName = existingByName.get(school.name);
    if ((sameId && sameId.name !== school.name) ||
        (sameName && String(sameName._id) !== String(school._id))) {
      throw new Error(`Institution data conflicts with legacy School "${school.name}".`);
    }
  }
  await assertExistingReferencesCanBeCopied(
    legacySchools.map((school) => String(school._id)),
    existingInstitutions.map((institution) => String(institution._id))
  );

  return { members, legacySchools };
}

async function migrateSchoolDataToInstitutions({ dryRun = false } = {}) {
  const { members, legacySchools } = await prepareMigrationPlan();
  if (dryRun) {
    return {
      dryRun: true,
      members: members.length,
      tarkwaAssignments: members.length - 1,
      ubidsAssignments: 1,
      legacySchoolsToCopy: legacySchools.length,
      targetNames: [TARKWA_NAME, EXPECTED_UBIDS_NAME],
    };
  }

  await Institution.collection.createIndex({ name: 1 }, { unique: true });

  for (const school of legacySchools) {
    await Institution.updateOne(
      { _id: school._id },
      {
        $setOnInsert: {
          name: school.name,
          active: school.active === undefined ? true : school.active,
          createdAt: school.createdAt || new Date(),
        },
      },
      { upsert: true }
    );
  }

  const [tarkwa, ubids] = await Promise.all([
    Institution.findOneAndUpdate(
      { name: TARKWA_NAME },
      { $setOnInsert: { name: TARKWA_NAME, active: true } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ),
    Institution.findOneAndUpdate(
      { name: EXPECTED_UBIDS_NAME },
      { $setOnInsert: { name: EXPECTED_UBIDS_NAME, active: true } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ),
  ]);

  const operations = members.map((member) => ({
    updateOne: {
      filter: { _id: member._id },
      update: { $set: { school: isUbidsMember(member) ? ubids._id : tarkwa._id } },
    },
  }));
  const result = await Member.bulkWrite(operations, { ordered: true });
  const [tarkwaCount, ubidsCount] = await Promise.all([
    Member.countDocuments({ school: tarkwa._id }),
    Member.countDocuments({ school: ubids._id }),
  ]);
  if (tarkwaCount !== 51 || ubidsCount !== 1) {
    throw new Error(`Post-migration assignment count mismatch: ${tarkwaCount} UMaT (Tarkwa), ${ubidsCount} UBIDS.`);
  }

  return {
    copiedLegacySchools: legacySchools.length,
    assigned: result.modifiedCount || 0,
    tarkwa: { id: String(tarkwa._id), count: tarkwaCount },
    ubids: { id: String(ubids._id), name: ubids.name, count: ubidsCount },
  };
}

if (require.main === module) {
  (async () => {
    await connectDB();
    const result = await migrateSchoolDataToInstitutions({
      dryRun: process.argv.includes('--dry-run'),
    });
    console.log(JSON.stringify(result));
    await disconnectDB();
  })().catch(async (error) => {
    console.error('School-to-institution migration failed:', error.message);
    await disconnectDB().catch(() => {});
    process.exitCode = 1;
  });
}

module.exports = {
  EXPECTED_MEMBER_COUNT,
  EXPECTED_UBIDS_MEMBER_ID,
  EXPECTED_UBIDS_NAME,
  TARKWA_NAME,
  isUbidsMember,
  validateApprovedPreview,
  validateLegacySchoolNames,
  migrateSchoolDataToInstitutions,
};
