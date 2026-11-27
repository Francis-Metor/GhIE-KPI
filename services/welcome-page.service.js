const mongoose = require('mongoose');
const {
  WelcomePageSettings, ExecutiveProfile, EventGallery, AuditLog,
} = require('../models');
const { HttpError } = require('../lib/http');

const SETTINGS_ID = 'ghie-umat';
const SOCIAL_FIELDS = ['facebook', 'instagram', 'linkedin', 'youtube', 'website'];
const EXECUTIVE_SOCIAL_FIELDS = ['linkedin', 'website'];
const DEFAULT_PAGE = {
  branding: { chapterName: 'GhIE-UMaT', logoUrl: '' },
  hero: {
    heading: 'Welcome to GhIE-UMaT',
    subtitle: 'Advancing Engineering Excellence, Innovation and Professional Development.',
    description: '',
    backgroundImageUrl: '',
    backgroundImageAlt: '',
    featuredImageUrl: '',
    featuredImageAlt: '',
    primaryButtonText: '',
    primaryButtonUrl: '',
    secondaryButtonText: '',
    secondaryButtonUrl: '',
  },
  about: {
    ghie: '', chapter: '', institutionalInformation: '', mission: '', vision: '',
    objectives: [], affiliations: [],
  },
  contact: { email: '', phone: '', location: '' },
  socialLinks: { facebook: '', instagram: '', linkedin: '', youtube: '', website: '' },
};

function object(value, label) {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, `${label} must be an object.`);
  return value;
}

function text(value, label, maxLength, fallback = '') {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string') throw new HttpError(400, `${label} must be text.`);
  const clean = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (clean.length > maxLength) throw new HttpError(400, `${label} must be ${maxLength} characters or fewer.`);
  return clean;
}

function optionalUrl(value, label, options = {}) {
  const raw = text(value, label, 2048);
  if (!raw) return '';
  if (options.allowLocal && (raw.startsWith('#') || (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')))) {
    return raw;
  }
  let url;
  try { url = new URL(raw); } catch { throw new HttpError(400, `${label} must be a valid HTTPS URL.`); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new HttpError(400, `${label} must be a valid HTTPS URL.`);
  }
  if (options.googleDrive) {
    const validHost = ['drive.google.com', 'www.drive.google.com'].includes(url.hostname);
    const folderPath = /^\/drive\/(?:u\/\d+\/)?folders\/[^/]+/.test(url.pathname) ||
      (url.pathname === '/folderview' && Boolean(url.searchParams.get('id')));
    if (!validHost || !folderPath) throw new HttpError(400, `${label} must be a Google Drive folder URL.`);
  }
  return url.href;
}

function stringList(value, label, maxCount = 20) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxCount) {
    throw new HttpError(400, `${label} must contain no more than ${maxCount} items.`);
  }
  return value.map((item, index) => {
    const clean = text(item, `${label} item ${index + 1}`, 500);
    if (!clean) throw new HttpError(400, `${label} cannot contain empty items.`);
    return clean;
  });
}

function socialLinks(value, fields) {
  const source = object(value, 'Social links');
  return Object.fromEntries(fields.map((field) => [
    field, optionalUrl(source[field], `${field} link`),
  ]));
}

function buildPageContent(value) {
  const source = object(value, 'Welcome page settings');
  const branding = object(source.branding, 'Branding');
  const hero = object(source.hero, 'Hero');
  const about = object(source.about, 'About');
  const contact = object(source.contact, 'Contact');
  const affiliations = about.affiliations || [];
  if (!Array.isArray(affiliations) || affiliations.length > 20) {
    throw new HttpError(400, 'Affiliations must contain no more than 20 items.');
  }
  const email = text(contact.email, 'Contact email', 254).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Contact email is not valid.');
  }
  const result = {
    branding: {
      chapterName: text(branding.chapterName, 'Chapter name', 100, DEFAULT_PAGE.branding.chapterName),
      logoUrl: optionalUrl(branding.logoUrl, 'Chapter logo URL'),
    },
    hero: {
      heading: text(hero.heading, 'Welcome heading', 140, DEFAULT_PAGE.hero.heading),
      subtitle: text(hero.subtitle, 'Welcome subtitle', 240, DEFAULT_PAGE.hero.subtitle),
      description: text(hero.description, 'Welcome description', 2000),
      backgroundImageUrl: optionalUrl(hero.backgroundImageUrl, 'Hero background image URL'),
      backgroundImageAlt: text(hero.backgroundImageAlt, 'Hero background image description', 200),
      featuredImageUrl: optionalUrl(hero.featuredImageUrl, 'Hero featured image URL'),
      featuredImageAlt: text(hero.featuredImageAlt, 'Hero featured image description', 200),
      primaryButtonText: text(hero.primaryButtonText, 'Primary button text', 60),
      primaryButtonUrl: optionalUrl(hero.primaryButtonUrl, 'Primary button URL', { allowLocal: true }),
      secondaryButtonText: text(hero.secondaryButtonText, 'Secondary button text', 60),
      secondaryButtonUrl: optionalUrl(hero.secondaryButtonUrl, 'Secondary button URL', { allowLocal: true }),
    },
    about: {
      ghie: text(about.ghie, 'About GhIE', 3000),
      chapter: text(about.chapter, 'About GhIE-UMaT', 3000),
      institutionalInformation: text(about.institutionalInformation, 'Institutional information', 3000),
      mission: text(about.mission, 'Mission', 2000),
      vision: text(about.vision, 'Vision', 2000),
      objectives: stringList(about.objectives, 'Objectives'),
      affiliations: affiliations.map((item, index) => {
        const row = object(item, `Affiliation ${index + 1}`);
        const label = text(row.label, `Affiliation ${index + 1} name`, 100);
        const url = optionalUrl(row.url, `Affiliation ${index + 1} URL`);
        if (!label || !url) throw new HttpError(400, 'Each affiliation needs a name and a valid HTTPS URL.');
        return { label, url };
      }),
    },
    contact: {
      email,
      phone: text(contact.phone, 'Contact phone', 40),
      location: text(contact.location, 'Location', 240),
    },
    socialLinks: socialLinks(source.socialLinks, SOCIAL_FIELDS),
  };
  return result;
}

function booleanValue(value, label, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new HttpError(400, `${label} must be true or false.`);
  return value;
}

function displayOrder(value) {
  if (value === undefined || value === null || value === '') return 0;
  const order = Number(value);
  if (!Number.isInteger(order) || order < 0 || order > 10000) {
    throw new HttpError(400, 'Display order must be a whole number from 0 to 10000.');
  }
  return order;
}

function buildExecutive(value) {
  const source = object(value, 'Executive profile');
  const fullName = text(source.fullName, 'Full name', 120);
  const position = text(source.position, 'Position', 120);
  if (!fullName || !position) throw new HttpError(400, 'Executive name and position are required.');
  return {
    fullName,
    position,
    identityKey: `${fullName.toLocaleLowerCase()}|${position.toLocaleLowerCase()}`,
    biography: text(source.biography, 'Biography', 2000),
    background: text(source.background, 'Professional or academic background', 2000),
    achievements: stringList(source.achievements, 'Achievements'),
    responsibilities: stringList(source.responsibilities, 'Responsibilities'),
    photographUrl: optionalUrl(source.photographUrl, 'Photograph URL'),
    photographAlt: text(source.photographAlt, 'Photograph description', 200),
    portfolioUrl: optionalUrl(source.portfolioUrl, 'Portfolio URL'),
    socialLinks: socialLinks(source.socialLinks, EXECUTIVE_SOCIAL_FIELDS),
    displayOrder: displayOrder(source.displayOrder),
    isActive: booleanValue(source.isActive, 'Active status', true),
    isPublished: booleanValue(source.isPublished, 'Publication status', false),
  };
}

function parseDate(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `${label} must be a valid date.`);
  return date;
}

function buildEvent(value) {
  const source = object(value, 'Event');
  const title = text(source.title, 'Event title', 160);
  if (!title) throw new HttpError(400, 'Event title is required.');
  const sampleImages = source.sampleImages === undefined ? [] : source.sampleImages;
  if (!Array.isArray(sampleImages) || sampleImages.length > 8) {
    throw new HttpError(400, 'Select no more than 8 sample photographs.');
  }
  return {
    title,
    description: text(source.description, 'Event description', 3000),
    eventDate: parseDate(source.eventDate, 'Event date'),
    location: text(source.location, 'Event location', 240),
    category: text(source.category, 'Event category', 80),
    coverImageUrl: optionalUrl(source.coverImageUrl, 'Event cover photograph URL'),
    coverImageAlt: text(source.coverImageAlt, 'Event cover photograph description', 200),
    sampleImages: sampleImages.map((item, index) => {
      const row = object(item, `Sample photograph ${index + 1}`);
      const url = optionalUrl(row.url, `Sample photograph ${index + 1} URL`);
      if (!url) throw new HttpError(400, `Sample photograph ${index + 1} needs an image URL.`);
      return { url, alt: text(row.alt, `Sample photograph ${index + 1} description`, 200) };
    }),
    googleDriveUrl: optionalUrl(source.googleDriveUrl, 'Google Drive gallery URL', { googleDrive: true }),
    registrationUrl: optionalUrl(source.registrationUrl, 'Event registration URL'),
    informationUrl: optionalUrl(source.informationUrl, 'Event information URL'),
    displayOrder: displayOrder(source.displayOrder),
    isPublished: booleanValue(source.isPublished, 'Publication status', false),
  };
}

function serializeExecutive(record, admin = false) {
  return {
    id: String(record._id),
    fullName: record.fullName,
    position: record.position,
    biography: record.biography || '',
    background: record.background || '',
    achievements: record.achievements || [],
    responsibilities: record.responsibilities || [],
    photographUrl: record.photographUrl || '',
    photographAlt: record.photographAlt || '',
    portfolioUrl: record.portfolioUrl || '',
    socialLinks: record.socialLinks || {},
    ...(admin ? {
      displayOrder: record.displayOrder || 0,
      isActive: record.isActive !== false,
      isPublished: Boolean(record.isPublished),
    } : {}),
  };
}

function serializeEvent(record, admin = false) {
  return {
    id: String(record._id),
    title: record.title,
    description: record.description || '',
    eventDate: record.eventDate ? new Date(record.eventDate).toISOString() : null,
    location: record.location || '',
    category: record.category || '',
    coverImageUrl: record.coverImageUrl || '',
    coverImageAlt: record.coverImageAlt || '',
    sampleImages: record.sampleImages || [],
    googleDriveUrl: record.googleDriveUrl || '',
    registrationUrl: record.registrationUrl || '',
    informationUrl: record.informationUrl || '',
    ...(admin ? {
      displayOrder: record.displayOrder || 0,
      isPublished: Boolean(record.isPublished),
    } : {}),
  };
}

async function publishedSettingsRecord() {
  const settings = await WelcomePageSettings.findById(SETTINGS_ID).lean();
  if (!settings || settings.publicationStatus !== 'published') {
    throw new HttpError(404, 'The GhIE-UMaT welcome page is not published yet.');
  }
  return settings;
}

async function getPublicSettings() {
  const settings = await publishedSettingsRecord();
  return { settings: settings.published };
}

async function listPublicExecutives() {
  await publishedSettingsRecord();
  const rows = await ExecutiveProfile.find({ isActive: true, isPublished: true })
    .sort({ displayOrder: 1, fullName: 1 }).lean();
  return { executives: rows.map(serializeExecutive) };
}

async function listPublicEvents() {
  await publishedSettingsRecord();
  const rows = await EventGallery.find({ isPublished: true })
    .sort({ displayOrder: 1, eventDate: -1, title: 1 }).lean();
  return { events: rows.map(serializeEvent) };
}

async function getPublicEvent(id) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, 'Event not found.');
  await publishedSettingsRecord();
  const event = await EventGallery.findOne({ _id: id, isPublished: true }).lean();
  if (!event) throw new HttpError(404, 'Event not found.');
  return { event: serializeEvent(event) };
}

function adminPerson(person) {
  if (!person) return null;
  return { id: String(person._id || person), name: person.displayName || '', email: person.email || '' };
}

async function getAdminSettings() {
  const settings = await WelcomePageSettings.findById(SETTINGS_ID)
    .populate('updatedBy', 'displayName email')
    .populate('publishedBy', 'displayName email')
    .lean();
  return {
    draft: settings?.draft || DEFAULT_PAGE,
    publicationStatus: settings?.publicationStatus || 'draft',
    hasUnpublishedChanges: Boolean(settings?.hasUnpublishedChanges),
    publishedAt: settings?.publishedAt || null,
    updatedAt: settings?.updatedAt || null,
    updatedBy: adminPerson(settings?.updatedBy),
    publishedBy: adminPerson(settings?.publishedBy),
  };
}

async function getAdminPreview() {
  const [settings, executives, events] = await Promise.all([
    getAdminSettings(),
    ExecutiveProfile.find().sort({ displayOrder: 1, fullName: 1 }).lean(),
    EventGallery.find().sort({ displayOrder: 1, eventDate: -1, title: 1 }).lean(),
  ]);
  return {
    settings: settings.draft,
    executives: executives.map((record) => serializeExecutive(record, true)),
    events: events.map((record) => serializeEvent(record, true)),
  };
}

async function audit(actor, action, targetType, targetId, summary) {
  await AuditLog.create({
    actor: actor._id,
    actorRole: 'admin',
    action,
    targetType,
    ...(targetId && mongoose.isValidObjectId(targetId) ? { targetId } : {}),
    summary,
  });
}

async function saveDraft(input, actor) {
  const draft = buildPageContent(input);
  const settings = await WelcomePageSettings.findByIdAndUpdate(
    SETTINGS_ID,
    {
      $set: { draft, updatedBy: actor._id, hasUnpublishedChanges: true },
      $setOnInsert: { publicationStatus: 'draft' },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  await audit(actor, 'welcome.settings.update', 'WelcomePageSettings', null, 'Welcome page draft settings updated');
  return {
    draft: settings.draft,
    publicationStatus: settings.publicationStatus,
    hasUnpublishedChanges: settings.hasUnpublishedChanges,
    updatedAt: settings.updatedAt,
    updatedBy: adminPerson(actor),
  };
}

function assertPublishable(page) {
  if (!page.branding.chapterName || !page.hero.heading || !page.hero.description) {
    throw new HttpError(400, 'Add a chapter name, welcome heading, and welcome description before publishing.');
  }
}

async function publish(actor) {
  const current = await WelcomePageSettings.findById(SETTINGS_ID).lean();
  const draft = buildPageContent(current?.draft || DEFAULT_PAGE);
  assertPublishable(draft);
  const now = new Date();
  const settings = await WelcomePageSettings.findByIdAndUpdate(
    SETTINGS_ID,
    {
      $set: {
        draft, published: draft, publicationStatus: 'published',
        publishedAt: now, publishedBy: actor._id, updatedBy: actor._id, hasUnpublishedChanges: false,
      },
    },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  );
  await audit(actor, 'welcome.publish', 'WelcomePageSettings', null, 'Welcome page published');
  return {
    draft: settings.draft,
    publicationStatus: settings.publicationStatus,
    hasUnpublishedChanges: settings.hasUnpublishedChanges,
    publishedAt: settings.publishedAt,
    updatedAt: settings.updatedAt,
    updatedBy: adminPerson(actor),
    publishedBy: adminPerson(actor),
  };
}

async function unpublish(actor) {
  const settings = await WelcomePageSettings.findById(SETTINGS_ID);
  if (!settings || settings.publicationStatus !== 'published') {
    throw new HttpError(409, 'The welcome page is not currently published.');
  }
  settings.publicationStatus = 'unpublished';
  settings.updatedBy = actor._id;
  await settings.save();
  await audit(actor, 'welcome.unpublish', 'WelcomePageSettings', null, 'Welcome page unpublished');
  return {
    publicationStatus: settings.publicationStatus,
    hasUnpublishedChanges: settings.hasUnpublishedChanges,
    updatedAt: settings.updatedAt,
    updatedBy: adminPerson(actor),
  };
}

function normalizeId(id, label) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(404, `${label} not found.`);
}

async function listAdminExecutives() {
  const rows = await ExecutiveProfile.find().sort({ displayOrder: 1, fullName: 1 }).lean();
  return { executives: rows.map((row) => serializeExecutive(row, true)) };
}

async function createExecutive(input, actor) {
  const data = buildExecutive(input);
  try {
    const profile = await ExecutiveProfile.create({ ...data, updatedBy: actor._id });
    await audit(actor, 'welcome.executive.create', 'ExecutiveProfile', profile._id, `Executive profile ${profile.fullName} created`);
    return { executive: serializeExecutive(profile) };
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'An executive with this name and position already exists.');
    if (error?.name === 'ValidationError') throw new HttpError(400, error.message);
    throw error;
  }
}

async function updateExecutive(id, input, actor) {
  normalizeId(id, 'Executive profile');
  const data = buildExecutive(input);
  try {
    const profile = await ExecutiveProfile.findByIdAndUpdate(
      id, { ...data, updatedBy: actor._id }, { new: true, runValidators: true },
    );
    if (!profile) throw new HttpError(404, 'Executive profile not found.');
    await audit(actor, 'welcome.executive.update', 'ExecutiveProfile', profile._id, `Executive profile ${profile.fullName} updated`);
    return { executive: serializeExecutive(profile) };
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'An executive with this name and position already exists.');
    if (error?.name === 'ValidationError') throw new HttpError(400, error.message);
    throw error;
  }
}

async function deleteExecutive(id, actor) {
  normalizeId(id, 'Executive profile');
  const profile = await ExecutiveProfile.findByIdAndDelete(id);
  if (!profile) throw new HttpError(404, 'Executive profile not found.');
  await audit(actor, 'welcome.executive.delete', 'ExecutiveProfile', profile._id, `Executive profile ${profile.fullName} deleted`);
  return { ok: true };
}

async function listAdminEvents() {
  const rows = await EventGallery.find().sort({ displayOrder: 1, eventDate: -1, title: 1 }).lean();
  return { events: rows.map((row) => serializeEvent(row, true)) };
}

async function createEvent(input, actor) {
  const data = buildEvent(input);
  const event = await EventGallery.create({ ...data, updatedBy: actor._id });
  await audit(actor, 'welcome.event.create', 'EventGallery', event._id, `Event ${event.title} created`);
  return { event: serializeEvent(event) };
}

async function updateEvent(id, input, actor) {
  normalizeId(id, 'Event');
  const data = buildEvent(input);
  const event = await EventGallery.findByIdAndUpdate(
    id, { ...data, updatedBy: actor._id }, { new: true, runValidators: true },
  );
  if (!event) throw new HttpError(404, 'Event not found.');
  await audit(actor, 'welcome.event.update', 'EventGallery', event._id, `Event ${event.title} updated`);
  return { event: serializeEvent(event) };
}

async function deleteEvent(id, actor) {
  normalizeId(id, 'Event');
  const event = await EventGallery.findByIdAndDelete(id);
  if (!event) throw new HttpError(404, 'Event not found.');
  await audit(actor, 'welcome.event.delete', 'EventGallery', event._id, `Event ${event.title} deleted`);
  return { ok: true };
}

module.exports = {
  DEFAULT_PAGE,
  buildPageContent,
  buildExecutive,
  buildEvent,
  getPublicSettings,
  listPublicExecutives,
  listPublicEvents,
  getPublicEvent,
  getAdminSettings,
  getAdminPreview,
  saveDraft,
  publish,
  unpublish,
  listAdminExecutives,
  createExecutive,
  updateExecutive,
  deleteExecutive,
  listAdminEvents,
  createEvent,
  updateEvent,
  deleteEvent,
};
