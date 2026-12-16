const notice = document.getElementById('pageNotice');
const navToggle = document.getElementById('navToggle');
const welcomeNav = document.getElementById('welcomeNav');
const executiveDialog = document.getElementById('executiveDialog');
const lightbox = document.getElementById('lightbox');
const profileContent = document.getElementById('profileContent');

function safeUrl(value, allowLocal = true) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const raw = value.trim();
  if (allowLocal && (raw.startsWith('#') || (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')))) return raw;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function cloudinaryImageUrl(value, width) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.hostname !== 'res.cloudinary.com' || url.searchParams.has('__cld_token__') || /\/s--[^/]+--\//.test(url.pathname)) {
    return value;
  }
  const marker = '/image/upload/';
  const uploadIndex = url.pathname.indexOf(marker);
  if (uploadIndex < 0) return value;

  const pathAfterUpload = url.pathname.slice(uploadIndex + marker.length);
  const firstPathSegment = pathAfterUpload.split('/')[0];
  const isVersion = /^v\d+$/.test(firstPathSegment);
  const isTransformation = /^(?:a|b|bo|c|co|dpr|e|f|fl|h|l|o|q|r|t|u|w|x|y|z|g|ar|vc|so|eo|du|ac|br|cs|dn|fps|ki|sp|vs)_/.test(firstPathSegment);
  if (!isVersion && isTransformation) return value;

  url.pathname = `${url.pathname.slice(0, uploadIndex)}${marker}f_auto,q_auto,c_limit,w_${width}/${pathAfterUpload}`;
  return url.href;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clear(node) {
  node.replaceChildren();
}

function setImage(image, source, alt, loading = 'lazy', width = 1200) {
  const originalUrl = safeUrl(source, true);
  if (!originalUrl) {
    image.hidden = true;
    return false;
  }
  const deliveryUrl = cloudinaryImageUrl(originalUrl, width);
  image.alt = alt || '';
  image.loading = loading;
  image.decoding = 'async';
  image.fetchPriority = loading === 'eager' ? 'high' : 'auto';
  delete image.dataset.fallbackAttempted;
  image.onerror = () => {
    if (deliveryUrl !== originalUrl && image.dataset.fallbackAttempted !== 'true') {
      image.dataset.fallbackAttempted = 'true';
      image.src = originalUrl;
      return;
    }
    image.hidden = true;
  };
  image.src = deliveryUrl;
  image.hidden = false;
  return true;
}

function externalLink(label, value, className = '') {
  const url = safeUrl(value, false);
  if (!url) return null;
  const link = element('a', className, label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function internalLink(label, value, className = '') {
  const url = safeUrl(value, true);
  if (!url) return null;
  const link = element('a', className, label);
  link.href = url;
  if (/^https:\/\//i.test(url)) {
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  return link;
}

function showNotice(text) {
  notice.textContent = text;
  notice.hidden = false;
}

function emptyState(container, message) {
  const paragraph = element('p', 'empty-state', message);
  container.replaceChildren(paragraph);
}

function setupListPreview(containerId, buttonId, label) {
  const container = document.getElementById(containerId);
  const button = document.getElementById(buttonId);
  const itemCount = Array.from(container.children).filter((item) => !item.classList.contains('empty-state')).length;
  const canExpand = itemCount > 3;
  container.classList.toggle('is-collapsed', canExpand);
  button.hidden = !canExpand;
  button.setAttribute('aria-expanded', 'false');
  button.textContent = `Show all ${label} (${itemCount})`;
  button.onclick = () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    container.classList.toggle('is-collapsed', expanded);
    button.setAttribute('aria-expanded', String(!expanded));
    button.textContent = expanded ? `Show all ${label} (${itemCount})` : `Show fewer ${label}`;
  };
}

function renderHero(settings) {
  const { branding = {}, hero = {} } = settings;
  document.title = branding.chapterName || 'GhIE-UMaT';
  document.getElementById('chapterName').textContent = branding.chapterName || 'GhIE-UMaT';
  document.getElementById('footerChapterName').textContent = branding.chapterName || 'GhIE-UMaT';
  setImage(document.getElementById('chapterLogo'), branding.logoUrl, `${branding.chapterName || 'Chapter'} logo`, 'eager', 160);
  document.getElementById('heroHeading').textContent = hero.heading || 'Welcome to GhIE-UMaT';
  document.getElementById('heroSubtitle').textContent = hero.subtitle || '';
  document.getElementById('heroDescription').textContent = hero.description || '';
  const background = document.getElementById('heroBackground');
  if (setImage(background, hero.backgroundImageUrl, hero.backgroundImageAlt, 'eager', 1920)) {
    background.hidden = false;
  }
  const featuredFigure = document.getElementById('featuredFigure');
  const featured = document.getElementById('heroFeatured');
  featuredFigure.hidden = !setImage(featured, hero.featuredImageUrl, hero.featuredImageAlt, 'lazy', 800);
  const actions = document.getElementById('heroActions');
  actions.replaceChildren();
  const primary = internalLink(hero.primaryButtonText || 'Discover GhIE-UMaT', hero.primaryButtonUrl || '#about', 'welcome-button');
  const secondary = internalLink(hero.secondaryButtonText || 'Meet Our Executives', hero.secondaryButtonUrl || '#executives', 'welcome-button secondary');
  if (primary) actions.append(primary);
  if (secondary) actions.append(secondary);
}


function renderAbout(about = {}) {
  const aboutCards = document.getElementById('aboutCards');

  const paragraphs = [
    ['About GhIE', about.ghie],
    ['About GhIE-UMaT', about.chapter],
    ['Institutional information', about.institutionalInformation],
  ].filter(([, value]) => value);

  aboutCards.replaceChildren();

  if (paragraphs.length) {
    for (const [heading, text] of paragraphs) {
      const card = element('article', 'about-card');

      const title = element('h3', '', heading);
      const content = element('p', 'about-text', text);
      const readMore = element('a', 'read-more-btn', 'Read More');
      readMore.href = '#';
      readMore.setAttribute('role', 'button');
      readMore.setAttribute('aria-expanded', 'false');

readMore.addEventListener('click', (e) => {
    e.preventDefault();

    const expanded = content.classList.toggle('expanded');

    readMore.textContent = expanded ? 'Read Less' : 'Read More';
    readMore.setAttribute('aria-expanded', String(expanded));
});
      card.append(title, content, readMore);
      aboutCards.append(card);
    }

    updateAboutReadMore();
  } else {
    emptyState(
      aboutCards,
      'Chapter information will appear here once it has been added by an administrator.'
    );
  }
}

function updateAboutReadMore() {
  const isMobile = window.matchMedia('(max-width: 600px)').matches;

  document.querySelectorAll('.about-card').forEach(card => {
    const content = card.querySelector('.about-text');
    const button = card.querySelector('.read-more-btn');

    if (!isMobile) {
      content.classList.remove('expanded');
      button.style.display = 'none';
      button.textContent = 'Read more';
      button.setAttribute('aria-expanded', 'false');
      return;
    }

    // Temporarily remove expanded state to measure collapsed text.
    content.classList.remove('expanded');

    const needsExpansion =
      content.scrollHeight > content.clientHeight + 2;

    button.style.display = needsExpansion ? 'inline-block' : 'none';
  });
}

window.addEventListener('resize', updateAboutReadMore);


  const missionVision = document.getElementById('missionVision');
  missionVision.replaceChildren();
  for (const [heading, text] of [['Mission', about.mission], ['Vision', about.vision]]) {
    if (!text) continue;
    const card = element('article', 'mission-card');
    card.append(element('h3', '', heading), element('p', '', text));
    missionVision.append(card);
  }

  const objectivesWrap = document.getElementById('objectivesWrap');
  const objectivesList = document.getElementById('objectivesList');
  objectivesList.replaceChildren();
  const objectives = Array.isArray(about.objectives) ? about.objectives : [];
  objectivesWrap.hidden = objectives.length === 0;
  objectives.forEach((objective) => objectivesList.append(element('li', '', objective)));
  setupListPreview('objectivesList', 'objectivesToggle', 'objectives');

  const affiliations = document.getElementById('affiliations');
  affiliations.replaceChildren();
  const links = Array.isArray(about.affiliations) ? about.affiliations : [];
  affiliations.hidden = links.length === 0;
  links.forEach(({ label, url }) => {
    const link = externalLink(label, url);
    if (link) affiliations.append(link);
  });
  setupListPreview('affiliations', 'affiliationsToggle', 'affiliations');


function addListSection(parent, heading, entries) {
  if (!Array.isArray(entries) || !entries.length) return;
  parent.append(element('h3', '', heading));
  const list = element('ul');
  entries.forEach((entry) => list.append(element('li', '', entry)));
  parent.append(list);
}

function renderExecutiveProfile(executive) {
  clear(profileContent);
  const title = element('h2', '', executive.fullName);
  title.id = 'profileName';
  profileContent.append(title, element('p', 'executive-position', executive.position));
  if (executive.photographUrl) {
    const image = element('img');
    if (setImage(image, executive.photographUrl, executive.photographAlt || executive.fullName, 'lazy', 900)) profileContent.append(image);
  }
  if (executive.biography) profileContent.append(element('p', '', executive.biography));
  if (executive.background) {
    profileContent.append(element('h3', '', 'Background'), element('p', '', executive.background));
  }
  addListSection(profileContent, 'Responsibilities', executive.responsibilities);
  addListSection(profileContent, 'Achievements', executive.achievements);
  const links = element('div', 'profile-links');
  const portfolio = externalLink('Portfolio', executive.portfolioUrl);
  const linkedIn = externalLink('LinkedIn', executive.socialLinks?.linkedin);
  const website = externalLink('Professional website', executive.socialLinks?.website);
  [portfolio, linkedIn, website].filter(Boolean).forEach((link) => links.append(link));
  if (links.childElementCount) profileContent.append(links);
  executiveDialog.showModal();
}

function renderExecutives(executives) {
  const grid = document.getElementById('executiveGrid');
  grid.replaceChildren();
  if (!executives.length) {
    emptyState(grid, 'Executive profiles will appear here once the chapter has published them.');
    setupListPreview('executiveGrid', 'executiveToggle', 'executives');
    return;
  }
  executives.forEach((executive) => {
    const card = element('button', 'executive-card');
    card.type = 'button';
    card.setAttribute('aria-label', `View profile for ${executive.fullName}, ${executive.position}`);
    if (executive.photographUrl) {
      const image = element('img');
      if (setImage(image, executive.photographUrl, executive.photographAlt || executive.fullName, 'lazy', 480)) card.append(image);
    }
    if (!card.childElementCount) {
      const placeholder = element('span', 'executive-placeholder', (executive.fullName || '?').trim().slice(0, 1).toUpperCase());
      placeholder.setAttribute('aria-hidden', 'true');
      card.append(placeholder);
    }
    const info = element('span', 'executive-info');
    info.append(element('strong', '', executive.fullName), element('span', '', executive.position));
    card.append(info);
    card.addEventListener('click', () => renderExecutiveProfile(executive));
    grid.append(card);
  });
  setupListPreview('executiveGrid', 'executiveToggle', 'executives');
}

function dateText(value) {
  if (!value) return 'Date to be announced';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
}

function makePhotoButton(imageData, eventTitle) {
  const button = element('button', 'gallery-photo');
  button.type = 'button';
  const image = element('img');
  const alt = imageData.alt || `${eventTitle} photograph`;
  if (!setImage(image, imageData.url, alt, 'lazy', 800)) return null;
  button.setAttribute('aria-label', `Enlarge photograph: ${alt}`);
  button.append(image);
  button.addEventListener('click', () => {
    const lightboxImage = document.getElementById('lightboxImage');
    setImage(lightboxImage, imageData.url, alt, 'eager', 1600);
    document.getElementById('lightboxCaption').textContent = alt;
    lightbox.showModal();
  });
  return button;
}

function renderEvent(event, container) {
  const card = element('article', 'event-card');
  if (event.coverImageUrl) {
    const cover = element('img', 'event-cover');
    if (setImage(cover, event.coverImageUrl, event.coverImageAlt || event.title, 'lazy', 1280)) card.append(cover);
  }
  const content = element('div', 'event-content');
  if (event.category) content.append(element('span', 'event-category', event.category));
  content.append(element('h4', '', event.title));
  const metadata = [dateText(event.eventDate), event.location].filter(Boolean).join(' · ');
  content.append(element('p', 'event-meta', metadata));
  if (event.description) content.append(element('p', 'event-description', event.description));
  const links = element('div', 'event-links');
  const drive = externalLink('View All Photos', event.googleDriveUrl, 'drive-link');
  const registration = externalLink('Register', event.registrationUrl);
  const information = externalLink('More information', event.informationUrl);
  [drive, registration, information].filter(Boolean).forEach((link) => links.append(link));
  if (links.childElementCount) content.append(links);
  card.append(content);
  const samples = Array.isArray(event.sampleImages) ? event.sampleImages.slice(0, 8) : [];
  if (samples.length) {
    const sampleGrid = element('div', 'event-samples');
    samples.forEach((sample) => {
      const photo = makePhotoButton(sample, event.title);
      if (photo) sampleGrid.append(photo);
    });
    if (sampleGrid.childElementCount) card.append(sampleGrid);
  }
  container.append(card);
}

function renderEvents(events) {
  const upcoming = document.getElementById('upcomingEvents');
  const past = document.getElementById('pastEvents');
  upcoming.replaceChildren();
  past.replaceChildren();
  if (!events.length) {
    emptyState(upcoming, 'No events have been published yet.');
    emptyState(past, 'Published past events will appear here.');
    setupListPreview('upcomingEvents', 'upcomingEventsToggle', 'upcoming events');
    setupListPreview('pastEvents', 'pastEventsToggle', 'past events');
    renderGallery([]);
    return;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const forthcoming = [];
  const previous = [];
  events.forEach((event) => {
    const date = event.eventDate ? new Date(event.eventDate) : null;
    if (!date || Number.isNaN(date.getTime()) || date >= today) forthcoming.push(event);
    else previous.push(event);
  });
  forthcoming.forEach((event) => renderEvent(event, upcoming));
  previous.forEach((event) => renderEvent(event, past));
  if (!forthcoming.length) emptyState(upcoming, 'No upcoming events have been published.');
  if (!previous.length) emptyState(past, 'Published past events will appear here.');
  setupListPreview('upcomingEvents', 'upcomingEventsToggle', 'upcoming events');
  setupListPreview('pastEvents', 'pastEventsToggle', 'past events');
  renderGallery(events);
}

function renderGallery(events) {
  const grid = document.getElementById('galleryGrid');
  grid.replaceChildren();
  let count = 0;
  for (const event of events) {
    for (const image of (Array.isArray(event.sampleImages) ? event.sampleImages : []).slice(0, 8)) {
      if (count >= 24) break;
      const photo = makePhotoButton(image, event.title);
      if (photo) {
        grid.append(photo);
        count += 1;
      }
    }
    if (count >= 24) break;
  }
  if (!count) emptyState(grid, 'Selected event photographs will appear here when administrators add them.');
  setupListPreview('galleryGrid', 'galleryToggle', 'photographs');
}

function renderIndexImages(images) {
  const section = document.getElementById('indexImages');
  const grid = document.getElementById('indexImageGrid');
  grid.replaceChildren();
  const validImages = Array.isArray(images) ? images.filter((image) => image?.url) : [];
  section.hidden = validImages.length === 0;
  validImages.forEach((indexImage) => {
    const image = element('img', 'index-page-image');
    image.src = indexImage.url;
    image.alt = indexImage.label || '';
    image.loading = 'lazy';
    image.decoding = 'async';
    grid.append(image);
  });
}

function renderContact(settings) {
  const contact = settings.contact || {};
  const social = settings.socialLinks || {};
  document.getElementById('footerLocation').textContent = contact.location || '';
  const details = document.getElementById('contactDetails');
  details.replaceChildren();
  if (contact.email) {
    const email = element('a', '', contact.email);
    email.href = `mailto:${contact.email}`;
    details.append(email);
  }
  if (contact.phone) {
    const phone = contact.phone.replace(/[^0-9+]/g, '');
    if (phone) {
      const link = element('a', '', contact.phone);
      link.href = `tel:${phone}`;
      details.append(link);
    }
  }
  const socialLinks = document.getElementById('socialLinks');
  socialLinks.replaceChildren();
  for (const field of ['facebook', 'instagram', 'linkedin', 'youtube', 'website']) {
    const value = social[field];
    const link = externalLink(field[0].toUpperCase() + field.slice(1), value);
    if (link) socialLinks.append(link);
  }
}

async function loadWelcomePage() {
  try {
    const previewMode = new URLSearchParams(location.search).get('preview') === '1';
    const endpoint = previewMode ? '/api/admin/welcome-page/preview' : '/api/welcome-page';
    const response = await fetch(endpoint, { credentials: 'same-origin' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 404) {
        showNotice('The chapter welcome page is being prepared. Please visit again later.');
        return;
      }
      if (previewMode && (response.status === 401 || response.status === 403)) {
        showNotice('Sign in as an administrator to preview unpublished welcome page content.');
        return;
      }
      throw new Error(body.error || 'Welcome page content could not be loaded.');
    }
    const settings = body.settings || {};
    if (previewMode) showNotice('Administrator preview — this content is not necessarily published.');
    renderHero(settings);
    renderAbout(settings.about);
    renderContact(settings);
    const indexImagesResult = await fetch('/api/welcome-page/index-images', { credentials: 'same-origin' });
    const indexImagesBody = await indexImagesResult.json().catch(() => ({}));
    if (!indexImagesResult.ok) {
      throw new Error(indexImagesBody.error || 'Index page images could not be loaded.');
    }
    renderIndexImages(Array.isArray(indexImagesBody.images) ? indexImagesBody.images : []);
    if (previewMode) {
      renderExecutives(Array.isArray(body.executives) ? body.executives : []);
      renderEvents(Array.isArray(body.events) ? body.events : []);
    } else {
      const [executivesResult, eventsResult] = await Promise.all([
        fetch('/api/welcome-page/executives', { credentials: 'same-origin' }),
        fetch('/api/welcome-page/events', { credentials: 'same-origin' }),
      ]);
      const [executivesBody, eventsBody] = await Promise.all([
        executivesResult.json().catch(() => ({})),
        eventsResult.json().catch(() => ({})),
      ]);
      if (!executivesResult.ok || !eventsResult.ok) {
        throw new Error(executivesBody.error || eventsBody.error || 'Some chapter content could not be loaded.');
      }
      renderExecutives(Array.isArray(executivesBody.executives) ? executivesBody.executives : []);
      renderEvents(Array.isArray(eventsBody.events) ? eventsBody.events : []);
    }
  } catch (error) {
    showNotice(error.message || 'Welcome page content could not be loaded.');
  }
}

navToggle.addEventListener('click', () => {
  const open = navToggle.getAttribute('aria-expanded') !== 'true';
  navToggle.setAttribute('aria-expanded', String(open));
  navToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  welcomeNav.classList.toggle('open', open);
});
welcomeNav.querySelectorAll('a').forEach((link) => link.addEventListener('click', () => {
  navToggle.setAttribute('aria-expanded', 'false');
  navToggle.setAttribute('aria-label', 'Open navigation');
  welcomeNav.classList.remove('open');
}));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    navToggle.setAttribute('aria-expanded', 'false');
    navToggle.setAttribute('aria-label', 'Open navigation');
    welcomeNav.classList.remove('open');
  }
});
document.querySelector('[data-close-profile]').addEventListener('click', () => executiveDialog.close());
document.querySelector('[data-close-lightbox]').addEventListener('click', () => lightbox.close());

loadWelcomePage();
