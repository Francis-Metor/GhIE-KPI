const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);

const { WelcomePageSettings, AuditLog } = require('../../models');
const welcomePageService = require('../../services/welcome-page.service');

const actor = { _id: new mongoose.Types.ObjectId(), displayName: 'Chapter Admin', email: 'admin@example.com' };

test('welcome page content validation accepts plain text and normalizes contact email', () => {
  const content = welcomePageService.buildPageContent({
    branding: { chapterName: 'GhIE-UMaT' },
    hero: { heading: 'Welcome', description: 'Chapter introduction' },
    contact: { email: 'INFO@EXAMPLE.COM' },
    about: { objectives: ['  Develop professional skills  '] },
  });
  assert.equal(content.contact.email, 'info@example.com');
  assert.deepEqual(content.about.objectives, ['Develop professional skills']);
  assert.equal(content.hero.description, 'Chapter introduction');
});

test('welcome page validation rejects unsafe URLs and non-Google Drive gallery links', () => {
  assert.throws(() => welcomePageService.buildPageContent({
    branding: { logoUrl: 'javascript:alert(1)' },
  }), /HTTPS URL/);
  assert.throws(() => welcomePageService.buildEvent({
    title: 'Engineering seminar',
    googleDriveUrl: 'https://example.com/gallery',
  }), /Google Drive folder URL/);
});

test('public welcome page data is not available before publication', async (t) => {
  t.mock.method(WelcomePageSettings, 'findById', () => ({
    lean: async () => ({ publicationStatus: 'draft', draft: { hero: { heading: 'Draft only' } } }),
  }));
  await assert.rejects(welcomePageService.getPublicSettings(), (error) => error.status === 404);
});

test('public settings return only the published page content', async (t) => {
  const published = { branding: { chapterName: 'GhIE-UMaT' } };
  t.mock.method(WelcomePageSettings, 'findById', () => ({
    lean: async () => ({
      publicationStatus: 'published',
      draft: { branding: { chapterName: 'Unpublished draft' } },
      published,
      updatedBy: new mongoose.Types.ObjectId(),
    }),
  }));
  const result = await welcomePageService.getPublicSettings();
  assert.deepEqual(result, { settings: published });
  assert.equal(Object.hasOwn(result, 'updatedBy'), false);
});

test('saving welcome page edits updates the draft without overwriting published content', async (t) => {
  let update;
  t.mock.method(WelcomePageSettings, 'findByIdAndUpdate', async (_id, change) => {
    update = change;
    return {
      draft: change.$set.draft,
      publicationStatus: 'published',
      hasUnpublishedChanges: change.$set.hasUnpublishedChanges,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
  });
  t.mock.method(AuditLog, 'create', async () => []);
  const input = {
    branding: { chapterName: 'GhIE-UMaT' },
    hero: { heading: 'Welcome', description: 'Verified chapter information.' },
  };
  const result = await welcomePageService.saveDraft(input, actor);
  assert.equal(update.$set.draft.hero.description, 'Verified chapter information.');
  assert.equal(Object.hasOwn(update.$set, 'published'), false);
  assert.equal(update.$setOnInsert.publicationStatus, 'draft');
  assert.equal(update.$set.hasUnpublishedChanges, true);
  assert.equal(result.hasUnpublishedChanges, true);
  assert.equal(result.publicationStatus, 'published');
});

test('publishing an incomplete draft is rejected', async (t) => {
  t.mock.method(WelcomePageSettings, 'findById', () => ({
    lean: async () => ({
      draft: {
        branding: { chapterName: 'GhIE-UMaT' },
        hero: { heading: 'Welcome', description: '' },
      },
    }),
  }));
  const update = t.mock.method(WelcomePageSettings, 'findByIdAndUpdate', async () => {
    throw new Error('Publishing must not write an incomplete draft.');
  });
  await assert.rejects(welcomePageService.publish(actor), /welcome description/i);
  assert.equal(update.mock.callCount(), 0);
});
