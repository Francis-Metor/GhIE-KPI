const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
const M = require('../../models');

const oid = () => new mongoose.Types.ObjectId();
// validate() (not validateSync) is used so the pre-validate rules run, exactly as they do on save().
const paths = (doc) => doc.validate().then(() => [], (e) => Object.keys(e.errors || {}));
const bad = async (doc, p) => assert.ok((await paths(doc)).includes(p), `expected "${p}" to be invalid`);
const good = async (doc) => assert.deepEqual(await paths(doc), []);
const snapshot = { criterion: oid(), criterionName: 'Key contribution', category: oid(), categoryName: 'Leadership', awardMethod: 'manual', points: 10 };

test('all collections use the expected names', async () => {
  assert.deepEqual(M.all.map((m) => m.collection.name).sort(), [
    'activities', 'attendanceRecords', 'attendanceSessions', 'auditLogs', 'categories', 'criteria',
    'eventGalleries', 'executiveProfiles', 'feeSettings', 'importHistory', 'indexImages', 'institutions',
    'loginThrottles', 'memberDocuments', 'members', 'pointTransactions', 'publicationSettings',
    'registrationApplications', 'registrationFeeSettings', 'registrationPayments', 'schools',
    'systemSettings', 'users', 'venues', 'welcomePageSettings']);
});

test('School requires a trimmed unique name and defaults to active', async () => {
  const school = new M.School({ name: '  UMaT  ' });
  await good(school);
  assert.equal(school.name, 'UMaT');
  assert.equal(school.active, true);
  assert.ok(school.createdAt instanceof Date);
  assert.equal(M.School.schema.path('name').options.unique, true);
  await bad(new M.School({ name: '  ' }), 'name');
});

test('Institution stores a trimmed unique name and defaults to active', async () => {
  const institution = new M.Institution({ name: '  UMaT (Tarkwa)  ' });
  await good(institution);
  assert.equal(institution.name, 'UMaT (Tarkwa)');
  assert.equal(institution.active, true);
  assert.ok(institution.createdAt instanceof Date);
  assert.equal(M.Institution.collection.name, 'institutions');
  assert.equal(M.Institution.schema.path('name').options.unique, true);
  assert.equal(M.Institution.schema.path('payoutMethod').instance, 'String');
  assert.deepEqual(M.Institution.schema.path('payoutMethod').enumValues, ['bank', 'mobile_money']);
  assert.equal(M.Institution.schema.path('bankCode').instance, 'String');
  assert.equal(M.Institution.schema.path('accountNumber').instance, 'String');
  assert.equal(M.Institution.schema.path('accountName').instance, 'String');
  assert.equal(M.Institution.schema.path('paystackSubaccountCode').instance, 'String');
  assert.equal(M.Institution.schema.path('paystackTransferRecipientCode').instance, 'String');
  assert.equal(M.Institution.schema.path('payoutVerifiedAt').instance, 'Date');
  await bad(new M.Institution({ name: 'Invalid payout', payoutMethod: 'cash' }), 'payoutMethod');
});

test('FeeSettings are unique per school and default fees to zero', async () => {
  const school = oid();
  const settings = new M.FeeSettings({ school });
  await good(settings);
  assert.equal(settings.maleFee, 0);
  assert.equal(settings.femaleFee, 0);
  assert.ok(settings.updatedAt instanceof Date);
  assert.equal(M.FeeSettings.schema.path('school').options.ref, 'Institution');
  assert.equal(M.FeeSettings.schema.path('school').options.unique, true);
  await bad(new M.FeeSettings({ maleFee: 1 }), 'school');
  await bad(new M.FeeSettings({ school, maleFee: -1 }), 'maleFee');
  await bad(new M.FeeSettings({ school, femaleFee: 1.5 }), 'femaleFee');
});

test('Member normalizes ID and name, and validates email', async () => {
  const school = oid();
  const m = new M.Member({ memberId: ' ab 12 ', fullName: 'Ama  Mensah', email: 'Ama@Example.com', school, gender: 'female' });
  await good(m);
  assert.equal(m.memberIdNormalized, 'AB12');
  assert.equal(m.fullNameNormalized, 'ama mensah');
  assert.equal(m.email, 'ama@example.com');
  assert.equal(m.isVerified, false);
  assert.equal(String(m.school), String(school));
  assert.equal(M.Member.schema.path('school').options.ref, 'Institution');
  assert.equal(M.Member.schema.path('school').isRequired, true);
  assert.equal(M.Member.schema.path('school').options.index, true);
  assert.equal(M.Member.schema.path('gender').isRequired, true);
  assert.deepEqual(M.Member.schema.path('gender').enumValues, ['male', 'female']);
  await bad(new M.Member({ memberId: '1', fullName: 'X', email: 'nope', school }), 'email');
  await bad(new M.Member({ memberId: '1', fullName: 'X', school }), 'gender');
  await bad(new M.Member({ memberId: '3', fullName: 'X', school, gender: 'other' }), 'gender');
  await bad(new M.Member({ memberId: '2', fullName: 'X' }), 'school');
  await bad(new M.Member({ fullName: 'X', school }), 'memberId');
});

test('Member accounts must link to a member record', async () => {
  await bad(new M.User({ email: 'a@b.co', role: 'member' }), 'member');
  const superAdmin = new M.User({ email: 'a@b.co', role: 'admin' });
  await good(superAdmin);
  assert.equal(superAdmin.adminRole, 'super');
  assert.equal(superAdmin.assignedSchool, null);
  assert.equal(M.User.schema.path('assignedSchool').options.ref, 'Institution');
  await bad(new M.User({ email: 'sub@b.co', role: 'admin', adminRole: 'sub' }), 'assignedSchool');
  await good(new M.User({
    email: 'sub@b.co', role: 'admin', adminRole: 'sub', assignedSchool: oid(),
  }));
  await bad(new M.User({
    email: 'super@b.co', role: 'admin', adminRole: 'super', assignedSchool: oid(),
  }), 'assignedSchool');
});

test('registration payment records use integer pesewas and pending applications are not members', async () => {
  const settings = new M.RegistrationFeeSettings();
  assert.equal(settings.maleFee, undefined);
  assert.equal(settings.currency, 'GHS');
  await good(new M.RegistrationFeeSettings({ maleFee: 23000, femaleFee: 24000 }));
  await bad(new M.RegistrationFeeSettings({ maleFee: 230.5, femaleFee: 24000 }), 'maleFee');
  const application = new M.RegistrationApplication({
    registrationData: {
      memberId: 'A-1', fullName: 'Ama Mensah', gender: 'female', regionOfBirth: 'Ashanti',
      email: 'ama@example.com', phone: '0240000000', whatsappPhone: '0240000000',
      school: oid(), yearOfAdmission: 2020, certificationType: 'BSC',
      programmeOfStudy: 'Engineering', department: 'Engineering',
      profileImageUrl: 'data:image/jpeg;base64,abc', memberType: 'non-executive', status: 'active',
    },
    amount: 24000,
    currency: 'GHS',
    feeSnapshot: { maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true },
  });
  assert.equal(
    M.RegistrationApplication.schema.path('registrationData.school').options.ref,
    'Institution'
  );
  assert.equal(application.status, 'pending');
  assert.equal(
    M.RegistrationApplication.schema.path('feeSnapshot.school').options.ref,
    'Institution'
  );
  await good(application);
  assert.equal(application.emailNormalized, 'ama@example.com');
  const payment = new M.RegistrationPayment({
    application: application._id,
    reference: 'cp_unit_test',
    applicantEmail: 'ama@example.com',
    gender: 'female',
    amount: 24000,
    currency: 'GHS',
    feeSnapshot: { maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true },
  });
  assert.equal(payment.status, 'pending');
  assert.equal(payment.payoutStatus, 'not_required');
  await good(payment);
  for (const status of ['pending', 'success', 'failed', 'abandoned', 'reversed']) {
    const candidate = new M.RegistrationPayment({
      application: application._id,
      reference: `cp_${status}`,
      applicantEmail: 'ama@example.com',
      gender: 'female',
      amount: 24000,
      currency: 'GHS',
      feeSnapshot: { maleFee: 23000, femaleFee: 24000, currency: 'GHS', isEnabled: true },
      status,
    });
    await good(candidate);
  }
});

test('pending registration applications reserve both member ID and email', () => {
  const indexes = M.RegistrationApplication.schema.indexes();
  assert.ok(indexes.some(([fields, options]) =>
    fields.memberIdNormalized === 1 && options.unique === true));
  assert.ok(indexes.some(([fields, options]) =>
    fields.emailNormalized === 1 && options.unique === true &&
    options.partialFilterExpression.status === 'pending'));
});

test('Venue defaults to 500 m and rejects bad coordinates or radius', async () => {
  assert.equal(new M.Venue({ name: 'Hall', latitude: 5, longitude: -0.2 }).defaultRadiusMeters, 500);
  await bad(new M.Venue({ name: 'Hall', latitude: 95, longitude: 0 }), 'latitude');
  await bad(new M.Venue({ name: 'Hall', latitude: 5, longitude: 200 }), 'longitude');
  await bad(new M.Venue({ name: 'Hall', latitude: 5, longitude: 0, defaultRadiusMeters: 5 }), 'defaultRadiusMeters');
});

test('Activity radius override beats venue default', async () => {
  const venue = new M.Venue({ name: 'Hall', latitude: 1, longitude: 1 });
  const base = { title: 'Meet', startsAt: new Date(), venue: venue._id };
  assert.equal(new M.Activity(base).effectiveRadius(venue), 500);
  assert.equal(new M.Activity({ ...base, radiusOverrideMeters: 200 }).effectiveRadius(venue), 200);
});

test('Venue and activity reject invalid radius and time windows', async () => {
  await bad(new M.Venue({ name: 'Bad', latitude: 1, longitude: 1, defaultRadiusMeters: 9 }), 'defaultRadiusMeters');
  await bad(new M.Venue({ name: 'Bad', latitude: 91, longitude: 1 }), 'latitude');
  const startsAt = new Date('2026-01-02T10:00:00Z');
  await bad(new M.Activity({
    title: 'Bad window', startsAt, endsAt: new Date('2026-01-02T09:00:00Z'), venue: oid(),
  }), 'endsAt');
  await bad(new M.Activity({
    title: 'Bad attendance window', startsAt, venue: oid(),
    attendanceWindow: { opensAt: new Date('2026-01-02T11:00:00Z'), closesAt: new Date('2026-01-02T10:00:00Z') },
  }), 'attendanceWindow.closesAt');
});

test('Criterion needs a positive point value', async () => {
  const base = { name: 'X', category: oid() };
  await bad(new M.Criterion({ ...base, points: 0 }), 'points');
  await bad(new M.Criterion({ ...base, points: -3 }), 'points');
  await good(new M.Criterion({ ...base, points: 5 }));
});

test('QR tokens are random, URL-safe and only the hash is derivable', async () => {
  const a = M.AttendanceSession.generateToken();
  const b = M.AttendanceSession.generateToken();
  assert.notEqual(a.token, b.token);
  assert.match(a.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(a.tokenHash, M.AttendanceSession.hashToken(a.token));
  assert.notEqual(a.tokenHash, a.token);
});

test('Session is usable only while active and inside its time window', async () => {
  const now = Date.now();
  const s = new M.AttendanceSession({ startsAt: new Date(now - 1000), expiresAt: new Date(now + 60000), status: 'active' });
  assert.equal(s.isUsableAt(new Date(now)), true);
  assert.equal(s.isUsableAt(new Date(now + 120000)), false);
  s.status = 'revoked';
  assert.equal(s.isUsableAt(new Date(now)), false);
});

test('Attendance records allow rejected retries but only one accepted record per member and session', () => {
  const indexes = M.AttendanceRecord.schema.indexes();
  const unique = indexes.find(([fields, options]) => fields.member === 1 && fields.session === 1);
  assert.equal(unique[1].unique, true);
  assert.deepEqual(unique[1].partialFilterExpression, { result: 'accepted' });
});

test('Attendance records require a rejection reason only when rejected', async () => {
  const base = { member: oid(), session: oid(), activity: oid() };
  await bad(new M.AttendanceRecord({ ...base, result: 'rejected' }), 'rejectionReason');
  await good(new M.AttendanceRecord({ ...base, result: 'accepted' }));
});

test('Point transaction rules', async () => {
  const base = { member: oid(), criterionSnapshot: snapshot };
  await bad(new M.PointTransaction({ ...base, points: 10, source: 'manual' }), 'reason');
  await good(new M.PointTransaction({ ...base, points: 10, source: 'manual', reason: 'Led the workshop', awardedBy: oid() }));
  await bad(new M.PointTransaction({ ...base, points: 0, source: 'manual', reason: 'x', awardedBy: oid() }), 'points');
  await bad(new M.PointTransaction({ ...base, points: -5, source: 'manual', reason: 'x', awardedBy: oid() }), 'points');
  await bad(new M.PointTransaction({ ...base, points: -10, kind: 'reversal', source: 'manual', reason: 'x', awardedBy: oid() }), 'reversalOf');
  await good(new M.PointTransaction({ ...base, points: -10, kind: 'reversal', reversalOf: oid(), source: 'manual', reason: 'Awarded in error', awardedBy: oid() }));
  await bad(new M.PointTransaction({ ...base, points: 5, source: 'attendance' }), 'attendanceRecord');
  await good(new M.PointTransaction({ ...base, points: 2, kind: 'correction', correctionOf: oid(), source: 'manual', reason: 'Corrected amount', awardedBy: oid() }));
  await bad(new M.PointTransaction({ ...base, points: 2, kind: 'correction', source: 'manual', reason: 'Missing link', awardedBy: oid() }), 'correctionOf');
});

test('point transaction snapshots copy criterion history at award time', () => {
  const criterion = { _id: oid(), name: 'Attendance', awardMethod: 'automatic', points: 5 };
  const category = { _id: oid(), name: 'Participation' };
  const snapshot = M.PointTransaction.snapshotFor(criterion, category);
  criterion.name = 'Edited attendance';
  criterion.points = 10;
  assert.equal(snapshot.criterionName, 'Attendance');
  assert.equal(snapshot.points, 5);
  assert.equal(snapshot.categoryName, 'Participation');
  assert.equal(snapshot.awardMethod, 'automatic');
});

test('Point ledger and audit log refuse updates and deletes', async () => {
  await assert.rejects(M.PointTransaction.updateOne({}, { points: 99 }).exec(), /append-only/);
  await assert.rejects(M.PointTransaction.deleteMany({}).exec(), /append-only/);
  await assert.rejects(M.AuditLog.findOneAndUpdate({}, { summary: 'x' }).exec(), /append-only/);
  const t = new M.PointTransaction({ member: oid(), points: 1, source: 'attendance', attendanceRecord: oid(), criterionSnapshot: snapshot });
  t.isNew = false;
  await assert.rejects(t.save(), /append-only/);
});

test('Leaderboard is public only when published or inside its schedule', async () => {
  const now = new Date();
  const mk = (o) => new M.PublicationSetting(o);
  assert.equal(mk({}).isPublicAt(now), false);
  assert.equal(mk({ visibility: 'published' }).isPublicAt(now), true);
  assert.equal(mk({ visibility: 'scheduled', publishAt: new Date(+now - 1000) }).isPublicAt(now), true);
  assert.equal(mk({ visibility: 'scheduled', publishAt: new Date(+now + 60000) }).isPublicAt(now), false);
  assert.equal(mk({ visibility: 'scheduled', publishAt: new Date(+now - 5000), unpublishAt: new Date(+now - 1000) }).isPublicAt(now), false);
  assert.ok((await paths(mk({ publicFields: ['fullName', 'email'] }))).some((p) => p.startsWith('publicFields')));
});

test('System settings fall back to the spec default radius', async () => {
  assert.equal(M.SystemSetting.DEFAULTS.attendanceRadiusMeters, 500);
});

test('Confirmed defaults: 3 hour QR expiry, 100 m GPS accuracy', () => {
  assert.equal(M.SystemSetting.DEFAULTS.sessionExpiryMinutes, 180);
  assert.equal(M.SystemSetting.DEFAULTS.attendanceGpsAccuracyMaxMeters, 100);
});
