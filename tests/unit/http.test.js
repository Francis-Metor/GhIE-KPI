// Exercises the real Express app over HTTP. Database calls are stubbed, so no MongoDB is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const db = require('../../lib/db/connect');
const { Member, Institution, User } = require('../../models');
const { signSession, verifySession } = require('../../lib/auth/session');
const throttle = require('../../lib/auth/throttle');
const authService = require('../../services/auth.service');
const adminService = require('../../services/admin.service');
const memberAdminService = require('../../services/member-admin.service');
const memberExportService = require('../../services/member-export.service');
const feeSettingsService = require('../../services/fee-settings.service');
const analyticsService = require('../../services/analytics.service');
const adminReportService = require('../../services/admin-report.service');
const { HttpError } = require('../../lib/http');
const registrationFeeService = require('../../services/registration-fee.service');
const registrationPaymentService = require('../../services/registration-payment.service');
const registrationPaymentAdminService = require('../../services/registration-payment-admin.service');
const emailVerificationService = require('../../services/email-verification.service');
const welcomePageService = require('../../services/welcome-page.service');
const memberDocumentService = require('../../services/member-document.service');
const indexImageService = require('../../services/index-image.service');
const schoolService = require('../../services/school.service');
const institutionPayoutService = require('../../services/institution-payout.service');
const app = require('../../server');

let server, base;
test.before(async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const call = (path, { method = 'GET', token, headers = {}, body } = {}) => fetch(base + path, {
  method,
  headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(token && { Cookie: `cp_session=${token}` }), ...headers },
  body: body === undefined ? undefined : JSON.stringify(body),
});

// Pretend the database holds this user for findById(...).populate(...)
const stubUser = (user) => test.mock.method(User, 'findById', () => {
  const query = {
    populate() { return query; },
    then(resolve, reject) { return Promise.resolve(user).then(resolve, reject); },
  };
  return query;
});
const tokenFor = (role) => signSession({ _id: 'u1', role });

test('member login returns the verification requirement without setting a session', async () => {
  test.mock.method(throttle, 'assertAllowed', async () => {});
  const login = test.mock.method(authService, 'loginMember', async () => {
    throw new HttpError(403, 'Please verify your email before logging in.');
  });

  const response = await call('/api/auth/member/login', {
    method: 'POST',
    body: { email: 'member@example.com', reference: 'ST-001' },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: 'Please verify your email before logging in.',
  });
  assert.equal(login.mock.callCount(), 1);
  assert.equal(response.headers.get('set-cookie'), null);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('sub-admin login redirects to the school dashboard and signs the sub-admin role', async () => {
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  test.mock.method(throttle, 'assertAllowed', async () => {});
  test.mock.method(throttle, 'reset', async () => {});
  test.mock.method(authService, 'loginAdmin', async () => ({
    _id: 'sub-user',
    role: 'admin',
    adminRole: 'sub',
    assignedSchool: '507f1f77bcf86cd799439011',
    email: 'sub@example.com',
    displayName: 'Sub-admin',
  }));

  const response = await call('/api/auth/admin/login', {
    method: 'POST',
    body: {
      email: 'sub@example.com',
      reference: 'ABC123',
      next: '/attendance/scan.html?token=forbidden-for-sub-admin',
    },
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.redirect, '/admin/sub-admin.html');
  const cookie = response.headers.get('set-cookie');
  const token = decodeURIComponent(cookie.match(/cp_session=([^;]+)/)[1]);
  assert.equal(verifySession(token).adminRole, 'sub');

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('email verification hashes the token, checks expiry and clears token fields', async () => {
  let filter;
  let update;
  test.mock.method(Member, 'updateOne', async (query, changes) => {
    filter = query;
    update = changes;
    return { modifiedCount: 1 };
  });

  const rawToken = 'a'.repeat(64);
  const response = await call(
    `/api/verify-email?token=${rawToken}&email=${encodeURIComponent('Ama@Example.com')}`
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, message: 'Email verified.' });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(filter.email, 'ama@example.com');
  assert.equal(
    filter.verificationToken,
    crypto.createHash('sha256').update(rawToken).digest('hex')
  );
  assert.ok(filter.verificationTokenExpires.$gt instanceof Date);
  assert.deepEqual(update, {
    $set: { isVerified: true },
    $unset: { verificationToken: 1, verificationTokenExpires: 1 },
  });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('email verification page is served as a public static page', async () => {
  const response = await call('/member/verify-email.html');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /id="verifyEmailButton"/);
});

test('administration dashboard exposes institution payout setup and its CRUD wiring', async () => {
  const page = await call('/admin/administration.html');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h2>Manage Institutions<\/h2>/);
  assert.match(html, /id="schoolAddForm"/);
  assert.match(html, /id="schoolRows"/);
  assert.match(html, /Payout account/);
  assert.match(html, /id="subAdminPanel" hidden/);
  assert.match(html, /id="subAdminAddForm"/);
  assert.match(html, /id="subAdminSchool"/);
  assert.match(html, /id="subAdminRows"/);

  const script = await call('/js/admin-administration.js');
  assert.equal(script.status, 200);
  const javascript = await script.text();
  assert.match(javascript, /\/api\/admin\/schools\?includeInactive=true/);
  assert.match(javascript, /\/api\/admin\/payout-banks\?type=/);
  assert.match(javascript, /resolve-account\?/);
  assert.match(javascript, /\/payout`/);
  assert.match(javascript, /Bank Account/);
  assert.match(javascript, /Mobile Money/);
  assert.match(javascript, /data-payout-verify/);
  assert.match(javascript, /data-payout-save/);
  assert.match(javascript, /Review the resolved account name/);
  assert.match(javascript, /Paystack does not resolve mobile-money account names/);
  assert.match(javascript, /create the Paystack mobile-money recipient/);
  assert.match(javascript, /Confirm &amp; Save/);
  assert.match(javascript, /data-payout-save disabled/);
  assert.match(javascript, /form\.dataset\.verified === 'true'/);
  assert.match(javascript, /method: 'PUT', body: \{ payoutMethod, bankCode, accountNumber \}/);
  assert.match(javascript, /result\.account_name/);
  assert.match(javascript, /method: 'POST', body: \{ name:/);
  assert.match(javascript, /method: 'PATCH'/);
  assert.match(javascript, /\/api\/auth\/me/);
  assert.match(javascript, /\/api\/admin\/sub-admins/);
  assert.match(javascript, /status: 'disabled'/);

  const subAdminPage = await call('/admin/sub-admin.html');
  assert.equal(subAdminPage.status, 200);
  const subAdminHtml = await subAdminPage.text();
  assert.match(subAdminHtml, /GhIE Student Chapter Admin Panel/);
  assert.match(subAdminHtml, /class="top admin-subadmin-topbar"/);
  assert.match(subAdminHtml, /id="signOut" type="button" class="admin-signout"/);
  assert.match(subAdminHtml, /id="assignedSchoolName"/);
  assert.match(subAdminHtml, /id="memberSearchForm"/);
  assert.match(subAdminHtml, /id="memberRows"/);
  assert.match(subAdminHtml, /id="memberEditDialog"/);
  assert.match(subAdminHtml, /name="name"/);
  assert.match(subAdminHtml, /name="email"/);
  assert.match(subAdminHtml, /name="gender"/);
  assert.match(subAdminHtml, /name="referenceNumber"/);
  assert.match(subAdminHtml, /name="department"/);
  assert.match(subAdminHtml, /id="paymentSettingsForm"/);
  assert.match(subAdminHtml, /Male Fee \(GHS\)/);
  assert.match(subAdminHtml, /Female Fee \(GHS\)/);
  assert.match(subAdminHtml, /id="paymentSettingsUpdatedAt"/);
  assert.doesNotMatch(subAdminHtml, /adminShell|Manage Schools|Manage Sub-Admins/);
  const shellScript = await call('/js/admin-shell.js');
  const shellJavascript = await shellScript.text();
  assert.match(shellJavascript, /GhIE Student Chapter Admin Panel/);
  assert.match(shellJavascript, /class="admin-signout" id="signOut"/);
  assert.doesNotMatch(shellJavascript, /ClubPoint Admin/);
  const subAdminScript = await call('/js/sub-admin-dashboard.js');
  const subAdminJavascript = await subAdminScript.text();
  assert.match(subAdminJavascript, /\/api\/admin\/members\?/);
  assert.match(subAdminJavascript, /\/api\/auth\/me/);
  assert.match(subAdminJavascript, /\/api\/admin\/members\/\$\{encodeURIComponent\(memberId\)\}/);
  assert.match(subAdminJavascript, /memberEditDialog\.showModal\(\)/);
  assert.match(subAdminJavascript, /await loadMembers\(\)/);
  assert.match(subAdminJavascript, /api\('\/api\/admin\/fee-settings'\)/);
  assert.match(subAdminJavascript, /method: 'PUT'/);
  assert.match(subAdminJavascript, /paymentSettingsForm\.elements\.maleFee\.value/);
  assert.match(subAdminJavascript, /paymentSettingsForm\.elements\.femaleFee\.value/);
});

test('super-admin member editor retains full fields with one institution selector', async () => {
  const page = await call('/admin/members.html');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /name="memberId"/);
  assert.match(html, /name="fullName"/);
  assert.match(html, /name="phone"/);
  assert.match(html, /name="profileImageUrl"/);
  assert.match(html, /name="institution"/);
  assert.doesNotMatch(html, /<label>School/);

  const script = await call('/js/admin-members.js');
  assert.equal(script.status, 200);
  const javascript = await script.text();
  assert.match(javascript, /institutionLabel\.textContent = 'Institution'/);
  assert.match(javascript, /institutionSelect\.name = 'school'/);
  assert.match(javascript, /institutionHeader\.textContent = 'Institution'/);
  assert.match(javascript, /\/api\/admin\/schools\?includeInactive=true/);
  assert.match(javascript, /method: 'PATCH', body/);
});

test('email verification rejects expired or unmatched tokens and malformed input', async () => {
  const lookup = test.mock.method(Member, 'updateOne', async () => ({ modifiedCount: 0 }));
  const expiredOrUnmatched = await call(`/api/verify-email?token=${'b'.repeat(64)}&email=member%40example.com`);
  assert.equal(expiredOrUnmatched.status, 400);
  assert.deepEqual(await expiredOrUnmatched.json(), {
    error: 'The verification link is invalid or has expired.',
  });
  assert.ok(lookup.mock.calls[0].arguments[0].verificationTokenExpires.$gt instanceof Date);

  const malformed = await call('/api/verify-email?token=invalid&email=member%40example.com');
  assert.equal(malformed.status, 400);
  assert.equal(lookup.mock.callCount(), 1);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('resend verification endpoint applies throttling and delegates the email', async () => {
  let throttleKeys;
  const allowed = test.mock.method(throttle, 'assertAllowed', async (keys) => {
    throttleKeys = keys;
  });
  const recorded = test.mock.method(throttle, 'recordFailure', async (keys) => {
    assert.deepEqual(keys, throttleKeys);
  });
  const resend = test.mock.method(emailVerificationService, 'resendVerificationEmail', async () => ({
    ok: true,
    message: 'If this address belongs to an unverified member with an expired link, a new verification email will be sent.',
  }));

  const response = await call('/api/resend-verification', {
    method: 'POST',
    body: { email: 'member@example.com' },
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    ok: true,
    message: 'If this address belongs to an unverified member with an expired link, a new verification email will be sent.',
  });
  assert.match(throttleKeys[0].key, /^resend-verification:pair:/);
  assert.equal(allowed.mock.callCount(), 1);
  assert.equal(recorded.mock.callCount(), 1);
  assert.equal(resend.mock.calls[0].arguments[0], 'member@example.com');

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('protected routes reject signed-out requests', async () => {
  for (const path of ['/api/member/me', '/api/member/portal', '/api/member/documents', '/api/member/documents/e-card', '/api/member/documents/certificate', '/api/admin/admins', '/api/admin/registration-fees', '/api/admin/registration-payments', '/api/admin/analytics', '/api/admin/reports/attendance', '/api/admin/settings', '/api/auth/me']) {
    assert.equal((await call(path)).status, 401, path);
  }
});

test('a garbage or tampered cookie is treated as signed out', async () => {
  assert.equal((await call('/api/admin/admins', { token: 'not-a-token' })).status, 401);
  assert.equal((await call('/api/admin/admins', { token: tokenFor('admin').slice(0, -3) + 'abc' })).status, 401);
});

test('state-changing requests must be same-site JSON', async () => {
  const cross = await call('/api/auth/logout', { method: 'POST', body: {}, headers: { Origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  const paymentCross = await call('/api/payments/initialize', {
    method: 'POST', body: { registrationId: '0123456789abcdef01234567' },
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(paymentCross.status, 403);
  const plain = await fetch(base + '/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'x' });
  assert.equal(plain.status, 415);
  const ok = await call('/api/auth/logout', { method: 'POST', body: {} });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie') || '', /cp_session=;/);
});

test('a member cannot reach admin routes, and an admin cannot reach member routes', async () => {
  const member = { _id: 'u1', role: 'member', status: 'active', member: { _id: 'm1', status: 'active' } };
  stubUser(member);
  assert.equal((await call('/api/admin/admins', { token: tokenFor('member') })).status, 403);
  assert.equal((await call('/api/admin/admins', { method: 'POST', token: tokenFor('member'), body: { email: 'a@b.co', reference: '123456' } })).status, 403);
  assert.equal((await call('/api/admin/registration-fees', { method: 'PUT', token: tokenFor('member'), body: { maleFee: '1.00' } })).status, 403);
  test.mock.restoreAll(); test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  assert.equal((await call('/api/member/me', { token: tokenFor('admin') })).status, 403);
  test.mock.restoreAll(); test.mock.method(db, 'connectDB', async () => mongoose);
});

test('member document downloads are authenticated and always scoped to the signed-in member', async () => {
  assert.equal((await call('/api/member/documents/e-card?memberId=other')).status, 401);

  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  assert.equal((await call('/api/member/documents/e-card', { token: tokenFor('admin') })).status, 403);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'member', status: 'active', member: { _id: 'm1', status: 'active' } });
  const download = test.mock.method(memberDocumentService, 'getEcardDownload', async (memberId) => ({
    buffer: Buffer.from('private member card'),
    contentType: 'application/pdf',
    fileName: 'GH-001-ecard.pdf',
    memberId,
  }));
  const response = await call('/api/member/documents/e-card?memberId=other', { token: tokenFor('member') });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('content-disposition'), /GH-001-ecard\.pdf/);
  assert.equal(await response.text(), 'private member card');
  assert.equal(String(download.mock.calls[0].arguments[0]), 'm1');
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('disabled accounts and deactivated members lose access immediately', async () => {
  stubUser({ _id: 'u1', role: 'admin', status: 'disabled' });
  assert.equal((await call('/api/admin/admins', { token: tokenFor('admin') })).status, 401);
  test.mock.restoreAll(); test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'member', status: 'active', member: { _id: 'm1', status: 'inactive' } });
  assert.equal((await call('/api/member/me', { token: tokenFor('member') })).status, 401);
  test.mock.restoreAll(); test.mock.method(db, 'connectDB', async () => mongoose);
});

test('an admin session can list administrators and never receives password hashes', async () => {
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  test.mock.method(User, 'find', () => ({ sort: () => ({ select: () => ({ lean: async () => [{ _id: 'u1', email: 'a@b.co', displayName: 'A', status: 'active' }] }) }) }));
  const res = await call('/api/admin/admins', { token: tokenFor('admin') });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.admins.length, 1);
  assert.equal(body.currentUserId, 'u1');
  assert.ok(!JSON.stringify(body).includes('passwordHash'));
  test.mock.restoreAll();
});

test('registration fee reads and updates use the existing admin-only API', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  test.mock.method(registrationFeeService, 'getAdminSettings', async () => ({
    maleFee: '230.00', femaleFee: '240.00', currency: 'GHS', isEnabled: true,
  }));
  const update = test.mock.method(registrationFeeService, 'updateSettings', async () => ({
    maleFee: '231.00', femaleFee: '240.00', currency: 'GHS', isEnabled: true,
  }));

  const get = await call('/api/admin/registration-fees', { token: tokenFor('admin') });
  assert.equal(get.status, 200);
  assert.equal((await get.json()).maleFee, '230.00');
  const put = await call('/api/admin/registration-fees', {
    method: 'PUT', token: tokenFor('admin'), body: { maleFee: '231.00' },
  });
  assert.equal(put.status, 200);
  assert.deepEqual(update.mock.calls[0].arguments[0], { maleFee: '231.00' });
  assert.equal(String(update.mock.calls[0].arguments[1]._id), 'u1');
  const femalePut = await call('/api/admin/registration-fees', {
    method: 'PUT', token: tokenFor('admin'), body: { femaleFee: '241.00' },
  });
  assert.equal(femalePut.status, 200);
  assert.deepEqual(update.mock.calls[1].arguments[0], { femaleFee: '241.00' });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('admin dashboard no longer offers the Vercel Blob image uploader', async () => {
  const dashboard = await fetch(`${base}/admin/index.html`);
  assert.equal(dashboard.status, 200);
  const html = await dashboard.text();
  assert.doesNotMatch(html, /Index Page Images|admin-index-images\.js|type="file"/);

  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  const removedEndpoint = await call('/api/admin/upload-index-image', {
    method: 'POST',
    token: tokenFor('admin'),
    body: {},
  });
  assert.equal(removedEndpoint.status, 404);
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('school CRUD routes require admins and support list, create, edit, and soft delete', async () => {
  assert.equal((await call('/api/admin/schools')).status, 401);

  stubUser({ _id: 'member-1', role: 'member', status: 'active', member: { _id: 'm1', status: 'active' } });
  assert.equal((await call('/api/admin/schools', { token: tokenFor('member') })).status, 403);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  const schoolId = '507f1f77bcf86cd799439011';
  const list = test.mock.method(schoolService, 'listSchools', async () => [
    { _id: schoolId, name: 'UMaT', active: true },
  ]);
  const create = test.mock.method(schoolService, 'createSchool', async (input) => ({
    _id: schoolId, name: input.name, active: true,
  }));
  const update = test.mock.method(schoolService, 'updateSchool', async (id, input) => ({
    _id: id, ...input,
  }));
  const deactivate = test.mock.method(schoolService, 'deactivateSchool', async (id) => ({
    _id: id, name: 'UMaT', active: false,
  }));

  const activeList = await call('/api/admin/schools', { token: tokenFor('admin') });
  assert.equal(activeList.status, 200);
  assert.equal((await activeList.json()).schools[0].name, 'UMaT');
  const allList = await call('/api/admin/schools?includeInactive=true', { token: tokenFor('admin') });
  assert.equal(allList.status, 200);
  assert.equal(list.mock.calls[0].arguments[0], undefined);
  assert.equal(list.mock.calls[1].arguments[0], 'true');

  const created = await call('/api/admin/schools', {
    method: 'POST', token: tokenFor('admin'), body: { name: 'UMaT' },
  });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).school.active, true);
  assert.deepEqual(create.mock.calls[0].arguments[0], { name: 'UMaT' });

  const patched = await call(`/api/admin/schools/${schoolId}`, {
    method: 'PATCH', token: tokenFor('admin'), body: { name: 'Updated UMaT', active: false },
  });
  assert.equal(patched.status, 200);
  assert.deepEqual(update.mock.calls[0].arguments, [schoolId, { name: 'Updated UMaT', active: false }]);

  const deleted = await call(`/api/admin/schools/${schoolId}`, {
    method: 'DELETE', token: tokenFor('admin'), body: {},
  });
  assert.equal(deleted.status, 200);
  assert.equal((await deleted.json()).school.active, false);
  assert.equal(deactivate.mock.calls[0].arguments[0], schoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('institution account resolution is admin-only and returns the resolved Paystack preview', async () => {
  const institutionId = '507f1f77bcf86cd799439011';
  const endpoint = `/api/admin/institutions/${institutionId}/resolve-account`;
  assert.equal((await call(`${endpoint}?bankCode=057&accountNumber=0123456789`)).status, 401);
  assert.equal((await call('/api/admin/payout-banks')).status, 401);

  stubUser({
    _id: 'member-1', role: 'member', status: 'active',
    member: { _id: 'member-1', status: 'active' },
  });
  const memberRequests = await Promise.all([
    call(`${endpoint}?bankCode=057&accountNumber=0123456789`, { token: tokenFor('member') }),
    call('/api/admin/payout-banks?type=mobile_money', { token: tokenFor('member') }),
  ]);
  assert.deepEqual(memberRequests.map((response) => response.status), [403, 403]);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const subSchoolId = '507f1f77bcf86cd799439012';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: subSchoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: subSchoolId,
    status: 'active',
  });
  const subSave = await call(`/api/admin/institutions/${institutionId}/payout`, {
    method: 'PUT',
    token: subToken,
    body: { payoutMethod: 'bank', bankCode: '057', accountNumber: '0123456789' },
  });
  assert.equal(subSave.status, 403);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'admin-1', role: 'admin', status: 'active' });
  const resolveAccount = test.mock.method(
    institutionPayoutService,
    'resolveAccount',
    async () => ({ account_name: 'Resolved Account' })
  );
  const response = await call(`${endpoint}?bankCode=057&accountNumber=0123456789`, {
    token: tokenFor('admin'),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { account_name: 'Resolved Account' });
  assert.deepEqual(resolveAccount.mock.calls[0].arguments, [
    institutionId,
    { bankCode: '057', accountNumber: '0123456789' },
  ]);
  const listPayoutBanks = test.mock.method(
    institutionPayoutService,
    'listPayoutBanks',
    async () => ({ banks: [{ name: 'MTN', type: 'mobile_money' }] })
  );
  const banksResponse = await call('/api/admin/payout-banks?type=mobile_money', {
    token: tokenFor('admin'),
  });
  assert.equal(banksResponse.status, 200);
  assert.deepEqual(await banksResponse.json(), {
    banks: [{ name: 'MTN', type: 'mobile_money' }],
  });
  assert.equal(listPayoutBanks.mock.calls[0].arguments[0], 'mobile_money');
  const savePayoutSettings = test.mock.method(
    institutionPayoutService,
    'savePayoutSettings',
    async (id, input) => ({ _id: id, ...input, accountName: 'Paystack Resolved Name' })
  );
  const savedPayout = await call(`/api/admin/institutions/${institutionId}/payout`, {
    method: 'PUT',
    token: tokenFor('admin'),
    body: { payoutMethod: 'bank', bankCode: '057', accountNumber: '0123456789' },
  });
  assert.equal(savedPayout.status, 200);
  assert.deepEqual((await savedPayout.json()).institution, {
    _id: institutionId,
    payoutMethod: 'bank',
    bankCode: '057',
    accountNumber: '0123456789',
    accountName: 'Paystack Resolved Name',
  });
  assert.deepEqual(savePayoutSettings.mock.calls[0].arguments, [
    institutionId,
    { payoutMethod: 'bank', bankCode: '057', accountNumber: '0123456789' },
  ]);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('sub-admin endpoints are super-admin-only and expose CRUD operations', async () => {
  const subSchoolId = '507f1f77bcf86cd799439011';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: subSchoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: subSchoolId,
    status: 'active',
  });
  const subAdminRequests = [
    call('/api/admin/sub-admins', { token: subToken }),
    call('/api/admin/sub-admins', {
      method: 'POST', token: subToken,
      body: { email: 'new@example.com', reference: 'ABC123', assignedSchool: subSchoolId },
    }),
    call(`/api/admin/sub-admins/${subSchoolId}`, {
      method: 'PATCH', token: subToken, body: { status: 'disabled' },
    }),
    call(`/api/admin/sub-admins/${subSchoolId}`, { method: 'DELETE', token: subToken, body: {} }),
    call('/api/admin/schools', { token: subToken }),
    call('/api/admin/admins', { token: subToken }),
  ];
  for (const response of await Promise.all(subAdminRequests)) {
    assert.equal(response.status, 403);
  }

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const superToken = signSession({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
  });
  stubUser({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const id = '507f1f77bcf86cd799439012';
  const list = test.mock.method(adminService, 'listSubAdmins', async () => [{
    _id: id, email: 'sub@example.com', assignedSchool: { _id: subSchoolId, name: 'UMaT', active: true },
  }]);
  const create = test.mock.method(adminService, 'createSubAdmin', async (input) => ({
    _id: id, email: input.email, displayName: input.email, status: 'active',
    assignedSchool: input.assignedSchool,
  }));
  const update = test.mock.method(adminService, 'updateSubAdmin', async (subAdminId, input) => ({
    _id: subAdminId, email: 'sub@example.com', displayName: 'sub@example.com',
    status: input.status || 'active', assignedSchool: input.assignedSchool || subSchoolId,
  }));
  const remove = test.mock.method(adminService, 'deleteSubAdmin', async () => {});

  const listed = await call('/api/admin/sub-admins', { token: superToken });
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).subAdmins[0].assignedSchool.name, 'UMaT');
  assert.equal(list.mock.callCount(), 1);

  const created = await call('/api/admin/sub-admins', {
    method: 'POST', token: superToken,
    body: { email: 'sub@example.com', password: 'secret123', assignedSchool: subSchoolId },
  });
  assert.equal(created.status, 201);
  assert.deepEqual((await created.json()).subAdmin, {
    id, email: 'sub@example.com', displayName: 'sub@example.com',
    status: 'active', assignedSchool: subSchoolId,
  });
  assert.equal(create.mock.calls[0].arguments[1]._id, 'super-user');

  const patched = await call(`/api/admin/sub-admins/${id}`, {
    method: 'PATCH', token: superToken, body: { status: 'disabled' },
  });
  assert.equal(patched.status, 200);
  assert.equal((await patched.json()).subAdmin.status, 'disabled');
  assert.equal(update.mock.calls[0].arguments[0], id);

  const deleted = await call(`/api/admin/sub-admins/${id}`, {
    method: 'DELETE', token: superToken, body: {},
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { ok: true });
  assert.equal(remove.mock.calls[0].arguments[0], id);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('member lists and exports use the authenticated school scope, not the query parameter', async () => {
  const schoolId = '507f1f77bcf86cd799439011';
  const otherSchoolId = '507f1f77bcf86cd799439012';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
    status: 'active',
  });
  const memberList = test.mock.method(memberAdminService, 'listMembers', async () => ({ members: [] }));
  const analytics = test.mock.method(analyticsService, 'report', async () => ({
    rows: [], categories: [], summary: {},
  }));
  const reportScoring = test.mock.method(adminReportService, 'scoring', async () => ({
    rows: [], count: 0, totalPoints: 0,
  }));

  const requests = [
    call(`/api/admin/members?school=${otherSchoolId}`, { token: subToken }),
    call(`/api/admin/analytics/export?school=${otherSchoolId}&format=csv`, { token: subToken }),
    call(`/api/admin/reports/export?school=${otherSchoolId}&type=scoring`, { token: subToken }),
  ];
  const [members, scores, report] = await Promise.all(requests);
  assert.equal(members.status, 200);
  assert.equal(scores.status, 200);
  assert.equal(report.status, 200);
  assert.equal(memberList.mock.calls[0].arguments[0].school, otherSchoolId);
  assert.equal(memberList.mock.calls[0].arguments[1], schoolId);
  assert.equal(analytics.mock.calls[0].arguments[1], schoolId);
  assert.equal(reportScoring.mock.calls[0].arguments[1], schoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const superToken = signSession({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
  });
  stubUser({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const superList = test.mock.method(memberAdminService, 'listMembers', async () => ({ members: [] }));
  const superResponse = await call(`/api/admin/members?school=${otherSchoolId}`, { token: superToken });
  assert.equal(superResponse.status, 200);
  assert.equal(superList.mock.calls[0].arguments[1], otherSchoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('member PATCH scopes sub-admin edits and leaves super-admin edits unscoped', async () => {
  const memberId = '507f1f77bcf86cd799439013';
  const schoolId = '507f1f77bcf86cd799439011';
  const otherSchoolId = '507f1f77bcf86cd799439012';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
    status: 'active',
  });
  const subUpdate = test.mock.method(memberAdminService, 'updateMember', async () => ({ id: memberId }));
  const subResponse = await call(`/api/admin/members/${memberId}?school=${otherSchoolId}`, {
    method: 'PATCH', token: subToken, body: { name: 'Updated name' },
  });
  assert.equal(subResponse.status, 200);
  assert.equal(subUpdate.mock.calls[0].arguments[3], schoolId);
  assert.deepEqual(subUpdate.mock.calls[0].arguments[1], { name: 'Updated name' });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const superToken = signSession({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
  });
  stubUser({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const superUpdate = test.mock.method(memberAdminService, 'updateMember', async () => ({ id: memberId }));
  const superResponse = await call(`/api/admin/members/${memberId}?school=${otherSchoolId}`, {
    method: 'PATCH', token: superToken, body: { referenceNumber: 'ST-002' },
  });
  assert.equal(superResponse.status, 200);
  assert.equal(superUpdate.mock.calls[0].arguments[3], undefined);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('member profile export uses the assigned school for sub-admins and optional school for super admins', async () => {
  const schoolId = '507f1f77bcf86cd799439011';
  const otherSchoolId = '507f1f77bcf86cd799439012';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
    status: 'active',
  });
  const exportMembers = test.mock.method(memberExportService, 'exportMembers', async () => 'Name\r\nAma Mensah');
  const query = `school=${otherSchoolId}&from=2024-01-01&to=2024-01-31&columns=fullName%2Cemail`;
  const subResponse = await call(`/api/admin/export-members?${query}`, { token: subToken });
  assert.equal(subResponse.status, 200);
  assert.match(subResponse.headers.get('content-type'), /text\/csv/);
  assert.equal(await subResponse.text(), 'Name\r\nAma Mensah');
  assert.equal(exportMembers.mock.calls[0].arguments[0].school, otherSchoolId);
  assert.equal(exportMembers.mock.calls[0].arguments[0].from, '2024-01-01');
  assert.equal(exportMembers.mock.calls[0].arguments[0].to, '2024-01-31');
  assert.equal(exportMembers.mock.calls[0].arguments[0].columns, 'fullName,email');
  assert.equal(exportMembers.mock.calls[0].arguments[1], schoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const superToken = signSession({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
  });
  stubUser({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const superExport = test.mock.method(memberExportService, 'exportMembers', async () => '');
  const superResponse = await call(`/api/admin/export-members?school=${otherSchoolId}&from=2024-01-01`, {
    token: superToken,
  });
  assert.equal(superResponse.status, 200);
  assert.equal(superExport.mock.calls[0].arguments[1], otherSchoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('fee settings use assigned school for sub-admins and require a school for super admins', async () => {
  const schoolId = '507f1f77bcf86cd799439011';
  const otherSchoolId = '507f1f77bcf86cd799439012';
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
    status: 'active',
  });
  const getSettings = test.mock.method(feeSettingsService, 'getSchoolFeeSettings', async (school) => ({
    school, maleFee: '10.00', femaleFee: '12.00',
  }));
  const updateSettings = test.mock.method(feeSettingsService, 'updateSchoolFeeSettings', async (school) => ({
    school, maleFee: '10.00', femaleFee: '12.00',
  }));

  const subGet = await call(`/api/admin/fee-settings?school=${otherSchoolId}`, { token: subToken });
  assert.equal(subGet.status, 200);
  assert.equal((await subGet.json()).school, schoolId);
  const subPut = await call(`/api/admin/fee-settings?school=${otherSchoolId}`, {
    method: 'PUT', token: subToken, body: { maleFee: '10.00' },
  });
  assert.equal(subPut.status, 200);
  assert.equal(getSettings.mock.calls[0].arguments[0], schoolId);
  assert.equal(updateSettings.mock.calls[0].arguments[0], schoolId);
  assert.deepEqual(updateSettings.mock.calls[0].arguments[1], { maleFee: '10.00' });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  const superToken = signSession({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
  });
  stubUser({
    _id: 'super-user', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const superGetSettings = test.mock.method(feeSettingsService, 'getSchoolFeeSettings', async (school) => ({
    school, maleFee: '0.00', femaleFee: '0.00',
  }));
  const missingSchool = await call('/api/admin/fee-settings', { token: superToken });
  assert.equal(missingSchool.status, 400);
  const superGet = await call(`/api/admin/fee-settings?school=${otherSchoolId}`, { token: superToken });
  assert.equal(superGet.status, 200);
  assert.equal(superGetSettings.mock.calls[0].arguments[0], otherSchoolId);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('public member registration lists active schools', async () => {
  const schoolId = '507f1f77bcf86cd799439011';
  const schools = [{ _id: '507f1f77bcf86cd799439011', name: 'UMaT (Tarkwa)', active: true }];
  const list = test.mock.method(schoolService, 'listSchools', async () => schools);
  const response = await call('/api/member-registration/schools');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).schools, schools);
  assert.equal(list.mock.calls[0].arguments.length, 0);

  const feeLookup = test.mock.method(feeSettingsService, 'getPublicSchoolFeeSettings', async (school) => ({
    school, maleFee: '230.00', femaleFee: '240.00', currency: 'GHS', isEnabled: true,
  }));
  const fees = await call(`/api/member-registration/fees?school=${schoolId}`);
  assert.equal(fees.status, 200);
  assert.deepEqual(await fees.json(), {
    school: schoolId, maleFee: '230.00', femaleFee: '240.00', currency: 'GHS', isEnabled: true,
  });
  assert.equal(feeLookup.mock.calls[0].arguments[0], schoolId);

  const page = await call('/member/register.html');
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<label>Institution<select name="school" required>/);
  assert.ok(html.indexOf('<label>Institution<select') < html.indexOf('<label>Region of birth'));
  assert.doesNotMatch(html, /name="institution"/);
  const script = await call('/js/member-registration.js');
  const javascript = await script.text();
  assert.match(javascript, /\/api\/member-registration\/schools/);
  assert.match(javascript, /\/api\/member-registration\/fees\?school=/);
});

test('authenticated admin identity includes its admin role and school', async () => {
  const schoolId = '507f1f77bcf86cd799439011';
  const token = signSession({
    _id: 'u1', role: 'admin', adminRole: 'sub', assignedSchool: schoolId,
  });
  stubUser({
    _id: 'u1', role: 'admin', adminRole: 'sub',
    assignedSchool: { _id: schoolId, name: 'UMaT (Tarkwa)' },
    status: 'active', displayName: 'Sub-admin', email: 'sub@example.com',
  });
  const response = await call('/api/auth/me', { token });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).user, {
    role: 'admin',
    adminRole: 'sub',
    assignedSchool: schoolId,
    assignedSchoolName: 'UMaT (Tarkwa)',
    email: 'sub@example.com',
    name: 'Sub-admin',
  });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({
    _id: 'u1', role: 'admin', adminRole: 'super', assignedSchool: null,
    status: 'active',
  });
  const stale = await call('/api/auth/me', { token });
  assert.equal(stale.status, 401);
});

test('member registration returns a clear 400 for a school that is not active', async () => {
  test.mock.method(Institution, 'exists', async () => null);
  const response = await call('/api/members/register/pending', {
    method: 'POST',
    body: {
      memberId: 'ST-002',
      fullName: 'Ama Mensah',
      gender: 'female',
      regionOfBirth: 'Ashanti',
      email: 'ama@example.com',
      phone: '0240000000',
      whatsappPhone: '0240000000',
      school: '507f1f77bcf86cd799439011',
      yearOfAdmission: 2022,
      certificationType: 'BSC',
      programmeOfStudy: 'Engineering',
      profileImageUrl: 'data:image/jpeg;base64,abc=',
    },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'Please select a valid school' });

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('administrator payment history is paginated, searchable, and authorized', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  const list = test.mock.method(registrationPaymentAdminService, 'listRegistrationPayments', async (query) => ({
    payments: [],
    page: Number(query.page),
    limit: Number(query.limit),
    total: 0,
    pages: 0,
  }));
  const response = await call('/api/admin/registration-payments?page=2&limit=10&q=ama&status=success', {
    token: tokenFor('admin'),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(list.mock.calls[0].arguments[0], {
    page: '2', limit: '10', q: 'ama', status: 'success',
  });
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('mobile-money payout retries are restricted to super admins', async () => {
  const endpoint = '/api/admin/registration-payments/cp_retry/retry-payout';
  assert.equal((await call(endpoint, { method: 'POST' })).status, 401);

  test.mock.method(db, 'connectDB', async () => mongoose);
  const subToken = signSession({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: '507f1f77bcf86cd799439011',
  });
  stubUser({
    _id: 'sub-user', role: 'admin', adminRole: 'sub', assignedSchool: '507f1f77bcf86cd799439011',
    status: 'active',
  });
  assert.equal((await call(endpoint, { method: 'POST', token: subToken })).status, 403);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'super-user', role: 'admin', adminRole: 'super', status: 'active' });
  const retry = test.mock.method(registrationPaymentService, 'retryInstitutionPayout', async (reference) => ({
    reference,
    payoutStatus: 'pending',
  }));
  const response = await call(endpoint, {
    method: 'POST',
    token: tokenFor('admin'),
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    reference: 'cp_retry',
    payoutStatus: 'pending',
  });
  assert.deepEqual(retry.mock.calls[0].arguments, ['cp_retry']);
  test.mock.restoreAll();
});

test('Paystack webhook route preserves raw bytes and exempts only the exact signed endpoint from CSRF', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  const event = { event: 'charge.success', data: { reference: 'cp_test' } };
  const handler = test.mock.method(registrationPaymentService, 'processWebhook', async (rawBody, signature) => {
    assert.ok(Buffer.isBuffer(rawBody));
    assert.equal(rawBody.toString(), JSON.stringify(event));
    assert.equal(signature, 'signature');
    return { received: true };
  });
  const response = await call('/api/webhooks/paystack', {
    method: 'POST',
    headers: { Origin: 'https://api.paystack.co', 'paystack-signature': 'signature' },
    body: event,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { received: true });
  assert.equal(handler.mock.callCount(), 1);
  const otherWebhook = await call('/api/member-registration/paystack/webhook', {
    method: 'POST',
    headers: { Origin: 'https://api.paystack.co', 'paystack-signature': 'signature' },
    body: event,
  });
  assert.equal(otherWebhook.status, 403);
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('payment verification route delegates only its path reference to the verifier', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  const verify = test.mock.method(registrationPaymentService, 'verifyPayment', async (reference) => ({
    status: 'pending', reference, amount: '230.00', currency: 'GHS',
  }));
  const response = await call('/api/payments/verify/cp_test_ref');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: 'pending', reference: 'cp_test_ref', amount: '230.00', currency: 'GHS',
  });
  assert.equal(verify.mock.calls[0].arguments[0], 'cp_test_ref');
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('invalid payment references are rejected before contacting Paystack', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  await assert.rejects(registrationPaymentService.verifyPayment(''), /valid payment reference/);
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('Paystack initialization is available at the requested payment API path', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  const initialize = test.mock.method(registrationPaymentService, 'initializePaymentForApplication', async (id) => ({
    reference: 'cp_test',
    authorizationUrl: 'https://checkout.paystack.com/example',
    accessCode: 'test-access-code',
    amount: '230.00',
    currency: 'GHS',
  }));
  const response = await call('/api/payments/initialize', {
    method: 'POST',
    body: { registrationId: '0123456789abcdef01234567', amount: 1 },
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.payment.accessCode, 'test-access-code');
  assert.equal(body.payment.reference, 'cp_test');
  assert.equal(initialize.mock.calls[0].arguments[0], '0123456789abcdef01234567');
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('unknown API routes return JSON 404', async () => {
  const res = await call('/api/nope');
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not found.' });
});

test('database middleware awaits connection and skips queries when connection fails', async () => {
  test.mock.restoreAll();
  let connected = false;
  test.mock.method(db, 'connectDB', async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    connected = true;
  });
  const query = test.mock.method(indexImageService, 'listPublicIndexImages', async () => {
    assert.equal(connected, true);
    return [];
  });

  const response = await call('/api/welcome-page/index-images');
  assert.equal(response.status, 200);
  assert.equal(query.mock.callCount(), 1);

  test.mock.restoreAll();
  let queryRan = false;
  test.mock.method(console, 'error', () => {});
  test.mock.method(db, 'connectDB', async () => {
    throw new Error('Database connection failed.');
  });
  test.mock.method(indexImageService, 'listPublicIndexImages', async () => {
    queryRan = true;
    return [];
  });

  const failedConnection = await call('/api/welcome-page/index-images');
  assert.equal(failedConnection.status, 500);
  assert.deepEqual(await failedConnection.json(), { error: 'Database connection failed.' });
  assert.equal(queryRan, false);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('welcome page content is public while editorial APIs require an administrator', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  const publicSettings = test.mock.method(welcomePageService, 'getPublicSettings', async () => ({
    settings: { branding: { chapterName: 'GhIE-UMaT' } },
  }));
  const publicImages = test.mock.method(indexImageService, 'listPublicIndexImages', async () => ([
    { url: 'https://public.blob.vercel-storage.com/index-images/photo.jpg', label: 'Chapter', order: 0 },
  ]));
  const publicResponse = await call('/api/welcome-page');
  assert.equal(publicResponse.status, 200);
  assert.equal((await publicResponse.json()).settings.branding.chapterName, 'GhIE-UMaT');
  assert.equal(publicSettings.mock.callCount(), 1);
  const imagesResponse = await call('/api/welcome-page/index-images');
  assert.equal(imagesResponse.status, 200);
  assert.deepEqual((await imagesResponse.json()).images, [
    { url: 'https://public.blob.vercel-storage.com/index-images/photo.jpg', label: 'Chapter', order: 0 },
  ]);
  assert.equal(publicImages.mock.callCount(), 1);
  assert.equal((await call('/api/admin/welcome-page/settings')).status, 401);

  stubUser({ _id: 'u1', role: 'member', status: 'active', member: { _id: 'm1', status: 'active' } });
  const memberWrite = await call('/api/admin/welcome-page/executives', {
    method: 'POST', token: tokenFor('member'), body: { fullName: 'Not allowed', position: 'Visitor' },
  });
  assert.equal(memberWrite.status, 403);

  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
  stubUser({ _id: 'u1', role: 'admin', status: 'active' });
  test.mock.method(welcomePageService, 'getAdminPreview', async () => ({
    settings: { hero: { heading: 'Draft preview' } }, executives: [], events: [],
  }));
  const preview = await call('/api/admin/welcome-page/preview', { token: tokenFor('admin') });
  assert.equal(preview.status, 200);
  assert.equal((await preview.json()).settings.hero.heading, 'Draft preview');
  test.mock.restoreAll();
  test.mock.method(db, 'connectDB', async () => mongoose);
});

test('public index page has a dedicated lazy image section with no base64 decoding', async () => {
  const [pageResponse, scriptResponse] = await Promise.all([
    fetch(`${base}/`),
    fetch(`${base}/js/welcome-page.js`),
  ]);
  assert.equal(pageResponse.status, 200);
  assert.equal(scriptResponse.status, 200);
  const [html, script] = await Promise.all([pageResponse.text(), scriptResponse.text()]);
  assert.match(html, /id="indexImages"/);
  assert.match(html, /href="#indexImages">Gallery<\/a>/);
  assert.match(script, /function renderIndexImages\(images\)/);
  assert.match(script, /image\.src = indexImage\.url;/);
  assert.match(script, /image\.loading = 'lazy';/);
  assert.doesNotMatch(script, /base64|atob\s*\(|FileReader/i);
});

test('admin draft preview opens the public welcome page layout', async () => {
  const [previewResponse, adminResponse] = await Promise.all([
    fetch(`${base}/?preview=1`),
    fetch(`${base}/admin/welcome-page.html`),
  ]);
  assert.equal(previewResponse.status, 200);
  assert.equal(adminResponse.status, 200);
  const [previewHtml, adminHtml] = await Promise.all([
    previewResponse.text(),
    adminResponse.text(),
  ]);
  assert.match(previewHtml, /href="\/css\/welcome-page\.css"/);
  assert.match(previewHtml, /id="heroHeading"/);
  assert.match(adminHtml, /href="\/\?preview=1"/);
});

test('registration and sign-in pages use GhIE Students Chapter branding', async () => {
  const paths = [
    '/auth/login.html',
    '/admin/login.html',
    '/member/register.html',
    '/member/verify-email.html',
    '/member/payment-result.html',
  ];
  const responses = await Promise.all(paths.map((path) => fetch(`${base}${path}`)));
  const pages = await Promise.all(responses.map((response) => response.text()));
  responses.forEach((response) => assert.equal(response.status, 200));
  pages.forEach((html) => {
    assert.match(html, /GhIE Students Chapter/);
    assert.doesNotMatch(html, /ClubPoint/);
    assert.match(html, /<a class="home-arrow" href="\/" aria-label="Go to home page">←<\/a>/);
  });
  const registrationPage = pages[paths.indexOf('/member/register.html')];
  const genderOptions = registrationPage.match(/<label>Gender<select name="gender" required>([\s\S]*?)<\/select><\/label>/);
  const regionOptions = registrationPage.match(/<label>Region of birth<select name="regionOfBirth" required>([\s\S]*?)<\/select><\/label>/);
  assert.ok(genderOptions);
  assert.ok(regionOptions);
  assert.match(registrationPage, /<script defer src="https:\/\/cdn\.jsdelivr\.net\/npm\/face-api\.js@0\.22\.2\/dist\/face-api\.min\.js"><\/script>/);
  pages.forEach((html, index) => {
    if (index !== paths.indexOf('/member/register.html')) assert.doesNotMatch(html, /face-api\.min\.js/);
  });
  assert.deepEqual([...genderOptions[1].matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value), ['', 'male', 'female']);
  assert.deepEqual([...regionOptions[1].matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value), [
    '', 'Ahafo', 'Ashanti', 'Bono', 'Bono East', 'Central', 'Eastern', 'Greater Accra',
    'North East', 'Northern', 'Oti', 'Savannah', 'Upper East', 'Upper West', 'Volta',
    'Western', 'Western North',
  ]);
});

test('registration loads the tiny face-api models from the public models folder', async () => {
  const [pageResponse, scriptResponse] = await Promise.all([
    fetch(`${base}/member/register.html`),
    fetch(`${base}/js/member-registration.js`),
  ]);
  const [page, script] = await Promise.all([pageResponse.text(), scriptResponse.text()]);
  assert.equal(pageResponse.status, 200);
  assert.equal(scriptResponse.status, 200);
  assert.match(page, /id="photoCheckStatus"[^>]*>Preparing photo check\.\.\./);
  assert.match(page, /id="photoCheckPassed" name="photoCheckPassed" type="hidden" value="false"/);
  assert.match(page, /id="photoCheckBadge" class="photo-check-badge"[^>]*hidden>✓<\/span>/);
  assert.match(script, /async function loadFaceModels\(\)/);
  assert.match(script, /document\.addEventListener\('DOMContentLoaded', loadFaceModelsOnce, \{ once: true \}\)/);
  assert.deepEqual(
    [...script.matchAll(/window\.faceapi\.nets\.(tinyFaceDetector|faceLandmark68TinyNet)\.loadFromUri\('\/models'\)/g)]
      .map(([, model]) => model),
    ['tinyFaceDetector', 'faceLandmark68TinyNet'],
  );
  assert.match(script, /\.withFaceLandmarks\(true\)/);
  assert.match(script, /result\.landmarks\.getLeftEye\(\)/);
  assert.match(script, /result\.landmarks\.getRightEye\(\)/);
  assert.match(script, /Math\.atan2\(rightEye\.y - leftEye\.y, rightEye\.x - leftEye\.x\) \* \(180 \/ Math\.PI\)/);
  assert.match(script, /No face detected — please upload a clear photo of your face\./);
  assert.match(script, /Math\.abs\(headTiltDegrees\) > 10/);
  assert.match(script, /Please upload a photo with your head straight/);
  assert.match(script, /photoCheckPassed\.value = 'false'/);
  assert.match(script, /photoCheckPassed\.value = 'true'/);
  const modelFiles = [
    'tiny_face_detector_model-weights_manifest.json',
    'tiny_face_detector_model-shard1',
    'face_landmark_68_tiny_model-weights_manifest.json',
    'face_landmark_68_tiny_model-shard1',
  ];
  const modelResponses = await Promise.all(modelFiles.map((file) => fetch(`${base}/models/${file}`)));
  modelResponses.forEach((response) => assert.equal(response.status, 200));
});
