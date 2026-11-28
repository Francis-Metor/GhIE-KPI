// Exercises the real Express app over HTTP. Database calls are stubbed, so no MongoDB is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const db = require('../../lib/db/connect');
const { Member, User } = require('../../models');
const { signSession } = require('../../lib/auth/session');
const registrationFeeService = require('../../services/registration-fee.service');
const registrationPaymentService = require('../../services/registration-payment.service');
const registrationPaymentAdminService = require('../../services/registration-payment-admin.service');
const welcomePageService = require('../../services/welcome-page.service');
const memberDocumentService = require('../../services/member-document.service');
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

test('welcome page content is public while editorial APIs require an administrator', async () => {
  test.mock.method(db, 'connectDB', async () => mongoose);
  const publicSettings = test.mock.method(welcomePageService, 'getPublicSettings', async () => ({
    settings: { branding: { chapterName: 'GhIE-UMaT' } },
  }));
  const publicResponse = await call('/api/welcome-page');
  assert.equal(publicResponse.status, 200);
  assert.equal((await publicResponse.json()).settings.branding.chapterName, 'GhIE-UMaT');
  assert.equal(publicSettings.mock.callCount(), 1);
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

test('GhIE-UMaT welcome page is served by the existing Express static host', async () => {
  const response = await fetch(`${base}/ghie-umat/`);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Welcome to GhIE-UMaT/);
});
