const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const AdmZip = require('adm-zip');
const { PDFDocument } = require('pdf-lib');
const memberDocumentService = require('../../services/member-document.service');

function runMemberHome(profileImageUrl) {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {
        addEventListener() {},
        hidden: true,
        textContent: '',
        innerHTML: '',
        src: '',
      });
    }
    return elements.get(id);
  };
  const context = {
    document: { getElementById: element },
    URL,
    console,
    location: { href: '' },
    signOut() {},
    esc: (value) => String(value ?? ''),
    api: async (url) => {
      if (url === '/api/leaderboard') throw Object.assign(new Error('not published'), { status: 404 });
      return {
        member: { fullName: 'Ama Mensah', profileImageUrl },
        summary: { totalPoints: 0, transactionCount: 0, attendanceCount: 0, categoryTotals: [] },
        transactions: [],
        attendance: [],
      };
    },
  };
  const script = fs.readFileSync(require.resolve('../../public/js/member-home.js'), 'utf8');
  return vm.runInNewContext(script, context).then(() => elements.get('profileImage'));
}

test('member profile renders supported base64 photo formats', async () => {
  for (const format of ['jpeg', 'png', 'webp']) {
    const dataUrl = `data:image/${format};base64,SGVsbG8=`;
    const image = await runMemberHome(dataUrl);
    assert.equal(image.src, dataUrl);
    assert.equal(image.hidden, false);
  }
});

test('member profile continues to support HTTP(S) and Google Drive photos', async () => {
  const https = await runMemberHome('https://images.example.test/photo.jpg');
  assert.equal(https.src, 'https://images.example.test/photo.jpg');
  const drive = await runMemberHome('https://drive.google.com/file/d/abc123/view');
  assert.equal(drive.src, 'https://drive.google.com/uc?export=view&id=abc123');
});

test('member profile rejects unsupported and oversized image data URLs', async () => {
  assert.equal((await runMemberHome('data:image/svg+xml;base64,PHN2Zz4=')).hidden, true);
  assert.equal((await runMemberHome(`data:image/png;base64,${'a'.repeat(2800001)}`)).hidden, true);
});

test('e-card ZIP parser accepts named PDF cards and rejects invalid members and duplicates', () => {
  const archive = new AdmZip();
  archive.addFile('nested/GH-001.pdf', Buffer.from('%PDF-1.7\ncard'));
  archive.addFile('GH-002.pdf', Buffer.from('%PDF-1.7\ncard'));
  archive.addFile('GH-002.png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  archive.addFile('unknown.txt', Buffer.from('not a card'));
  const parsed = memberDocumentService.parseEcardArchive(archive.toBuffer());
  assert.deepEqual(parsed.cards.map((card) => card.memberId), ['GH-001']);
  assert.equal(parsed.cards[0].format, 'pdf');
  assert.equal(parsed.errors.length, 2);
  assert.ok(parsed.errors.some((error) => error.includes('more than one card')));
  assert.throws(() => memberDocumentService.parseEcardArchive(Buffer.alloc(0)), /ZIP file is empty/);
});

test('certificate renderer produces a readable single-page PDF', async () => {
  const template = await PDFDocument.create();
  template.addPage([600, 800]);
  const rendered = await memberDocumentService.renderCertificate(
    Buffer.from(await template.save()),
    'pdf',
    { fullName: 'Ama Mensah', memberId: 'GH-001' },
    { nameYPercent: 50, memberIdYPercent: 40, fontSize: 28 },
  );
  const result = await PDFDocument.load(rendered);
  assert.equal(result.getPageCount(), 1);
  await assert.rejects(
    memberDocumentService.renderCertificate(
      Buffer.from(await template.save()),
      'pdf',
      { fullName: 'Ama Mensah 😀', memberId: 'GH-001' },
      { nameYPercent: 50, memberIdYPercent: 40, fontSize: 28 },
    ),
    /cannot render characters/,
  );
});
