// Exercises the real Express app over HTTP. Database calls are stubbed, so no MongoDB is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const db = require('../../lib/db/connect');
const { Member, User } = require('../../models');
const { signSession } = require('../../lib/auth/session');
const throttle = require('../../lib/auth/throttle');
const authService = require('../../services/auth.service');
const { HttpError } = require('../../lib/http');
const registrationFeeService = require('../../services/registration-fee.service');
const registrationPaymentService = require('../../services/registration-payment.service');
const registrationPaymentAdminService = require('../../services/registration-payment-admin.service');
const emailVerificationService = require('../../services/email-verification.service');
const welcomePageService = require('../../services/welcome-page.service');
const memberDocumentService = require('../../services/member-document.service');
const indexImageService = require('../../services/index-image.service');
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
const stubUser = (user) => test.mock.method(User, 'findById', () => ({ populate: async () => user }));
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
