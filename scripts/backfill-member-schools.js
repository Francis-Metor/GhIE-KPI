const { connectDB, disconnectDB } = require('../lib/db/connect');
const { Member, Institution } = require('../models');

async function backfillMemberSchools() {
  const schools = await Institution.find({}).select('_id name').lean();
  let matched = 0;
  for (const school of schools) {
    const result = await Member.updateMany(
      { school: null, institution: school.name },
      { $set: { school: school._id } },
    );
    matched += result.modifiedCount || 0;
  }
  const unmatched = await Member.aggregate([
    { $match: { school: null } },
    { $group: { _id: { $ifNull: ['$institution', ''] }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]);
  return { matched, unmatched };
}

if (require.main === module) {
  (async () => {
    await connectDB();
    const { matched, unmatched } = await backfillMemberSchools();
    console.log(`Backfill complete: ${matched} members assigned to a matching school.`);
    if (unmatched.length) {
      const count = unmatched.reduce((total, item) => total + item.count, 0);
      console.log(`${count} members remain unmatched; assign their school manually:`);
      for (const item of unmatched) {
        console.log(`  Institution "${item._id || '(blank)'}": ${item.count}`);
      }
    } else {
      console.log('All members have a school reference.');
    }
    await disconnectDB();
  })().catch((error) => {
    console.error('Member school backfill failed:', error.message);
    process.exit(1);
  });
}

module.exports = { backfillMemberSchools };
