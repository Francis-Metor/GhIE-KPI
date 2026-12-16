const { connectDB, disconnectDB } = require('../lib/db/connect');
const { Institution } = require('../models');

const DEFAULT_SCHOOLS = Object.freeze(['UMaT (Tarkwa)', 'UMaT (Essikado)']);

async function seedDefaultSchools() {
  for (const name of DEFAULT_SCHOOLS) {
    await Institution.updateOne(
      { name },
      { $setOnInsert: { name, active: true } },
      { upsert: true },
    );
  }
}

if (require.main === module) {
  (async () => {
    await connectDB();
    await seedDefaultSchools();
    console.log('Default schools are present.');
    await disconnectDB();
  })().catch((error) => {
    console.error('School seed failed:', error.message);
    process.exit(1);
  });
}

module.exports = { DEFAULT_SCHOOLS, seedDefaultSchools };
