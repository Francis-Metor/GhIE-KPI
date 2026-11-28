const crypto = require('crypto');
const path = require('path');
const { Readable } = require('stream');
const AdmZip = require('adm-zip');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const { v2: cloudinary } = require('cloudinary');
const { Member, MemberDocument, SystemSetting, AuditLog } = require('../models');
const { HttpError } = require('../lib/http');
const { normalizeMemberId } = require('../lib/validation/normalize');

const CERTIFICATE_SETTING = 'member-certificate-template';
const ECARD_STAGING_PREFIX = 'clubpoint/member-documents/staging/ecards/';
const CERTIFICATE_STAGING_PREFIX = 'clubpoint/member-documents/staging/certificates/';
const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const MAX_ARCHIVE_CONTENT_BYTES = 100 * 1024 * 1024;
const MAX_CARD_BYTES = 12 * 1024 * 1024;
const MAX_CARD_COUNT = 500;
const MAX_TEMPLATE_BYTES = 15 * 1024 * 1024;

function configureCloudinary() {
  const options = { secure: true };
  if (process.env.CLOUDINARY_CLOUD_NAME) options.cloud_name = process.env.CLOUDINARY_CLOUD_NAME;
  if (process.env.CLOUDINARY_API_KEY) options.api_key = process.env.CLOUDINARY_API_KEY;
  if (process.env.CLOUDINARY_API_SECRET) options.api_secret = process.env.CLOUDINARY_API_SECRET;
  cloudinary.config(options);
  const config = cloudinary.config();
  if (!config.cloud_name || !config.api_key || !config.api_secret) {
    throw new HttpError(503, 'Document storage is not configured. Set CLOUDINARY_URL or the Cloudinary cloud name, API key and API secret.');
  }
  return config;
}

function getUploadSignature(kind) {
  const config = configureCloudinary();
  const prefix = kind === 'ecards' ? ECARD_STAGING_PREFIX
    : kind === 'certificate' ? CERTIFICATE_STAGING_PREFIX : null;
  if (!prefix) throw new HttpError(400, 'Choose a supported document type.');

  const timestamp = Math.floor(Date.now() / 1000);
  const publicId = `${prefix}${crypto.randomUUID()}`;
  const params = { public_id: publicId, timestamp, type: 'authenticated' };
  return {
    apiKey: config.api_key,
    cloudName: config.cloud_name,
    publicId,
    resourceType: 'raw',
    timestamp,
    type: 'authenticated',
    signature: cloudinary.utils.api_sign_request(params, config.api_secret),
  };
}

function validateStagingId(publicId, kind) {
  const prefix = kind === 'ecards' ? ECARD_STAGING_PREFIX : CERTIFICATE_STAGING_PREFIX;
  if (typeof publicId !== 'string' || !publicId.startsWith(prefix) ||
      !/^[a-f0-9-]{36}$/.test(publicId.slice(prefix.length))) {
    throw new HttpError(400, 'Uploaded document reference is not valid.');
  }
}

async function getCloudinaryResource(publicId) {
  configureCloudinary();
  try {
    return await cloudinary.api.resource(publicId, { resource_type: 'raw', type: 'authenticated' });
  } catch (error) {
    if (error?.http_code === 404) throw new HttpError(404, 'Uploaded document was not found in storage.');
    throw error;
  }
}

async function downloadCloudinaryAsset(publicId, format, maxBytes) {
  configureCloudinary();
  const url = cloudinary.utils.private_download_url(publicId, format, {
    resource_type: 'raw',
    type: 'authenticated',
    expires_at: Math.floor(Date.now() / 1000) + 300,
  });
  const response = await fetch(url);
  if (!response.ok) throw new HttpError(response.status === 404 ? 404 : 502, 'Document could not be retrieved from storage.');
  const size = Number(response.headers.get('content-length'));
  if (Number.isFinite(size) && size > maxBytes) throw new HttpError(413, 'Uploaded document is too large.');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > maxBytes) throw new HttpError(413, 'Uploaded document is too large.');
  return buffer;
}

function validFileContent(buffer, format) {
  if (format === 'pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  if (format === 'png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (format === 'jpg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  return false;
}

function parseEcardArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new HttpError(400, 'The e-card ZIP file is empty.');
  if (buffer.length > MAX_ARCHIVE_BYTES) throw new HttpError(413, 'The e-card ZIP file must be no larger than 25 MB.');

  let entries;
  try {
    entries = new AdmZip(buffer).getEntries();
  } catch {
    throw new HttpError(400, 'The e-card ZIP file is invalid or damaged.');
  }
  if (entries.length > MAX_CARD_COUNT + 100) throw new HttpError(400, 'The ZIP contains too many files.');

  const cardsByMemberId = new Map();
  const duplicateMemberIds = new Set();
  const errors = [];
  let totalUncompressedBytes = 0;
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const fileName = path.posix.basename(entry.entryName.replace(/\\/g, '/'));
    const match = fileName.match(/^(.+)\.(pdf|png|jpe?g)$/i);
    if (!match) {
      errors.push(`${fileName}: use a PDF, PNG or JPEG named with the member ID.`);
      continue;
    }

    const memberId = normalizeMemberId(match[1]);
    const format = match[2].toLowerCase() === 'jpeg' ? 'jpg' : match[2].toLowerCase();
    const size = Number(entry.header.size);
    totalUncompressedBytes += size;
    if (size > MAX_CARD_BYTES) {
      errors.push(`${fileName}: file exceeds the 12 MB limit.`);
      continue;
    }
    if (totalUncompressedBytes > MAX_ARCHIVE_CONTENT_BYTES) {
      throw new HttpError(413, 'The uncompressed e-card ZIP contents exceed 100 MB.');
    }
    if (!memberId) {
      errors.push(`${fileName}: the member ID is missing.`);
      continue;
    }
    if (duplicateMemberIds.has(memberId)) continue;
    if (cardsByMemberId.has(memberId)) {
      cardsByMemberId.delete(memberId);
      duplicateMemberIds.add(memberId);
      errors.push(`${fileName}: more than one card was provided for this member ID.`);
      continue;
    }

    const data = entry.getData();
    if (!validFileContent(data, format)) {
      errors.push(`${fileName}: file contents do not match the file type.`);
      continue;
    }
    cardsByMemberId.set(memberId, { memberId, format, originalName: fileName, data });
  }
  if (cardsByMemberId.size > MAX_CARD_COUNT) throw new HttpError(400, 'The ZIP contains more than 500 e-cards.');
  return { cards: [...cardsByMemberId.values()], errors };
}

function uploadBuffer(buffer, options) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
      if (error) reject(error);
      else resolve(result);
    });
    Readable.from([buffer]).pipe(stream);
  });
}

async function importEcards(publicId, actor) {
  validateStagingId(publicId, 'ecards');
  const staged = await getCloudinaryResource(publicId);
  if (staged.format !== 'zip') throw new HttpError(400, 'Upload a ZIP archive of member e-cards.');
  if (staged.bytes > MAX_ARCHIVE_BYTES) throw new HttpError(413, 'The e-card ZIP file must be no larger than 25 MB.');
  const archive = await downloadCloudinaryAsset(publicId, 'zip', MAX_ARCHIVE_BYTES);
  const parsed = parseEcardArchive(archive);
  const memberIds = parsed.cards.map((card) => card.memberId);
  const members = await Member.find({ memberIdNormalized: { $in: memberIds } })
    .select('_id memberId memberIdNormalized').lean();
  const memberById = new Map(members.map((member) => [member.memberIdNormalized, member]));
  const errors = [...parsed.errors];
  const matchingCards = [];
  for (const card of parsed.cards) {
    const member = memberById.get(card.memberId);
    if (!member) errors.push(`${card.originalName}: no member matches this ID.`);
    else matchingCards.push({ ...card, member });
  }
  if (!matchingCards.length) throw new HttpError(400, 'No e-cards matched existing members. Name each PDF or image with its member ID.');

  const uploaded = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(4, matchingCards.length) }, async () => {
    while (next < matchingCards.length) {
      const card = matchingCards[next++];
      try {
        const cloudinaryAsset = await uploadBuffer(card.data, {
          public_id: `clubpoint/member-documents/ecards/${card.member._id}`,
          resource_type: 'raw',
          type: 'authenticated',
          overwrite: true,
          unique_filename: false,
          use_filename: false,
        });
        uploaded.push({
          member: card.member._id,
          kind: 'ecard',
          cloudinaryPublicId: cloudinaryAsset.public_id,
          format: card.format,
          originalName: card.originalName,
          updatedBy: actor._id,
        });
      } catch (error) {
        console.error(`Unable to store e-card for member ${card.member.memberId}.`, error);
        errors.push(`${card.originalName}: could not be stored.`);
      }
    }
  });
  await Promise.all(workers);

  if (uploaded.length) {
    await MemberDocument.bulkWrite(uploaded.map((document) => ({
      updateOne: {
        filter: { member: document.member, kind: document.kind },
        update: { $set: document },
        upsert: true,
      },
    })));
    await AuditLog.create({
      actor: actor._id,
      actorRole: 'admin',
      action: 'member.documents.ecards.bulk_upload',
      targetType: 'MemberDocument',
      summary: `${uploaded.length} member e-card(s) uploaded`,
      metadata: { uploaded: uploaded.length, failed: errors.length },
    });
  }

  const cleanup = await cloudinary.uploader.destroy(publicId, {
    resource_type: 'raw',
    type: 'authenticated',
    invalidate: true,
  });
  if (cleanup.result !== 'ok' && cleanup.result !== 'not found') {
    throw new HttpError(502, 'E-cards were processed, but the temporary ZIP could not be removed from storage.');
  }
  return { uploaded: uploaded.length, failed: errors.length, errors: errors.slice(0, 50) };
}

function imageFormatIsValid(buffer, format) {
  return (format === 'png' || format === 'jpg') && validFileContent(buffer, format);
}

async function saveCertificateTemplate(input, actor) {
  const { publicId } = input || {};
  validateStagingId(publicId, 'certificate');
  const asset = await getCloudinaryResource(publicId);
  const format = String(asset.format || '').toLowerCase();
  if (!['pdf', 'png', 'jpg', 'jpeg'].includes(format)) {
    throw new HttpError(400, 'Certificate templates must be a one-page PDF, PNG or JPEG.');
  }
  if (asset.bytes > MAX_TEMPLATE_BYTES) throw new HttpError(413, 'The certificate template must be no larger than 15 MB.');
  const normalizedFormat = format === 'jpeg' ? 'jpg' : format;
  const buffer = await downloadCloudinaryAsset(publicId, normalizedFormat, MAX_TEMPLATE_BYTES);
  if (format === 'pdf') {
    let template;
    try {
      template = await PDFDocument.load(buffer);
    } catch {
      throw new HttpError(400, 'The certificate PDF could not be read.');
    }
    if (template.getPageCount() !== 1) throw new HttpError(400, 'Certificate PDF templates must contain exactly one page.');
  } else if (!imageFormatIsValid(buffer, normalizedFormat)) {
    throw new HttpError(400, 'The certificate image contents do not match the file type.');
  }

  const nameYPercent = Number(input.nameYPercent ?? 50);
  const memberIdYPercent = Number(input.memberIdYPercent ?? 40);
  const fontSize = Number(input.fontSize ?? 28);
  if (!Number.isFinite(nameYPercent) || nameYPercent < 5 || nameYPercent > 95 ||
      !Number.isFinite(memberIdYPercent) || memberIdYPercent < 5 || memberIdYPercent > 95 ||
      !Number.isFinite(fontSize) || fontSize < 10 || fontSize > 72) {
    throw new HttpError(400, 'Certificate text positions must be between 5% and 95%; font size must be 10–72 points.');
  }

  const previous = await SystemSetting.findOne({ key: CERTIFICATE_SETTING }).lean();
  const value = {
    publicId,
    format: normalizedFormat,
    nameYPercent,
    memberIdYPercent,
    fontSize,
    originalName: String(asset.original_filename || 'Certificate template').slice(0, 200),
  };
  await SystemSetting.findOneAndUpdate(
    { key: CERTIFICATE_SETTING },
    { $set: { value, updatedBy: actor._id } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  await AuditLog.create({
    actor: actor._id,
    actorRole: 'admin',
    action: 'member.documents.certificate_template.update',
    targetType: 'SystemSetting',
    targetId: previous?._id,
    summary: 'Member certificate template updated',
    before: previous?.value || null,
    after: value,
  });
  return { configured: true, ...value };
}

async function getCertificateTemplateSettings() {
  const setting = await SystemSetting.findOne({ key: CERTIFICATE_SETTING }).lean();
  if (!setting?.value) {
    return { configured: false, nameYPercent: 50, memberIdYPercent: 40, fontSize: 28 };
  }
  const { publicId, ...safeSettings } = setting.value;
  return { configured: true, ...safeSettings };
}

async function getDocumentAvailability(memberId) {
  const [ecard, certificate] = await Promise.all([
    MemberDocument.exists({ member: memberId, kind: 'ecard' }),
    SystemSetting.exists({ key: CERTIFICATE_SETTING }),
  ]);
  return { ecardAvailable: Boolean(ecard), certificateAvailable: Boolean(certificate) };
}

async function getEcardDownload(memberId) {
  const document = await MemberDocument.findOne({ member: memberId, kind: 'ecard' }).lean();
  if (!document) throw new HttpError(404, 'Your e-card is not available yet.');
  const buffer = await downloadCloudinaryAsset(document.cloudinaryPublicId, document.format, MAX_CARD_BYTES);
  const extension = document.format === 'jpg' ? 'jpg' : document.format;
  return {
    buffer,
    contentType: document.format === 'pdf' ? 'application/pdf' : `image/${extension === 'jpg' ? 'jpeg' : extension}`,
    fileName: `${normalizeMemberId(document.originalName.replace(/\.[^.]+$/, '')) || 'member'}-ecard.${extension}`,
  };
}

async function renderCertificate(buffer, format, member, settings) {
  let document;
  if (format === 'pdf') {
    document = await PDFDocument.load(buffer);
  } else {
    document = await PDFDocument.create();
    const page = document.addPage([595.28, 841.89]);
    const image = format === 'png' ? await document.embedPng(buffer) : await document.embedJpg(buffer);
    const scale = Math.min(page.getWidth() / image.width, page.getHeight() / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    page.drawImage(image, {
      x: (page.getWidth() - width) / 2,
      y: (page.getHeight() - height) / 2,
      width,
      height,
    });
  }

  const page = document.getPage(0);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const name = String(member.fullName || '');
  const memberId = String(member.memberId || '');
  try {
    font.encodeText(name);
    font.encodeText(memberId);
  } catch {
    throw new HttpError(422, 'This certificate font cannot render characters in the member name or ID.');
  }
  const fontSize = Number(settings.fontSize) || 28;
  const nameSize = Math.min(fontSize, (page.getWidth() * 0.85) / Math.max(font.widthOfTextAtSize(name, fontSize), 1) * fontSize);
  const idSize = Math.min(14, (page.getWidth() * 0.85) / Math.max(font.widthOfTextAtSize(memberId, 14), 1) * 14);
  page.drawText(name, {
    x: (page.getWidth() - font.widthOfTextAtSize(name, nameSize)) / 2,
    y: page.getHeight() * (1 - Number(settings.nameYPercent) / 100),
    size: nameSize,
    font,
    color: rgb(0, 0, 0),
  });
  page.drawText(memberId, {
    x: (page.getWidth() - font.widthOfTextAtSize(memberId, idSize)) / 2,
    y: page.getHeight() * (1 - Number(settings.memberIdYPercent) / 100),
    size: idSize,
    font,
    color: rgb(0, 0, 0),
  });
  return Buffer.from(await document.save());
}

async function getCertificateDownload(member) {
  const setting = await SystemSetting.findOne({ key: CERTIFICATE_SETTING }).lean();
  if (!setting?.value) throw new HttpError(404, 'Your certificate is not available yet.');
  const template = setting.value;
  const background = await downloadCloudinaryAsset(template.publicId, template.format, MAX_TEMPLATE_BYTES);
  const buffer = await renderCertificate(background, template.format, member, template);
  const safeMemberId = normalizeMemberId(member.memberId).replace(/[^A-Z0-9._-]/g, '_') || 'member';
  return { buffer, fileName: `${safeMemberId}-certificate.pdf` };
}

module.exports = {
  CERTIFICATE_SETTING,
  getUploadSignature,
  parseEcardArchive,
  importEcards,
  saveCertificateTemplate,
  getCertificateTemplateSettings,
  getDocumentAvailability,
  getEcardDownload,
  getCertificateDownload,
  renderCertificate,
};
