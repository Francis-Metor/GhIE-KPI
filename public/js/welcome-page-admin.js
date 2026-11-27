const SETTINGS_URL = '/api/admin/welcome-page/settings';
const EXECUTIVES_URL = '/api/admin/welcome-page/executives';
const EVENTS_URL = '/api/admin/welcome-page/events';
const message = document.getElementById('welcomePageMsg');
let draft = null;
let executives = [];
let events = [];

function setMessage(text, kind = '') {
  message.textContent = text;
  message.className = `msg${kind ? ` ${kind}` : ''}`;
}

function getPath(source, path) {
  return path.split('.').reduce((value, key) => value && value[key], source);
}

function setPath(target, path, value) {
  const keys = path.split('.');
  let current = target;
  for (const key of keys.slice(0, -1)) current = current[key] ||= {};
  current[keys[keys.length - 1]] = value;
}

function lines(value) {
  return String(value || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function parseAffiliations(value) {
  return lines(value).map((line) => {
    const split = line.indexOf('|');
    return split < 0
      ? { label: line, url: '' }
      : { label: line.slice(0, split).trim(), url: line.slice(split + 1).trim() };
  });
}

function parseSampleImages(value) {
  return lines(value).map((line) => {
    const split = line.indexOf('|');
    return {
      url: (split < 0 ? line : line.slice(0, split)).trim(),
      alt: split < 0 ? '' : line.slice(split + 1).trim(),
    };
  });
}

function collectForm(form, mode) {
  const result = {};
  for (const field of form.elements) {
    if (!field.name) continue;
    let value = field.type === 'checkbox' ? field.checked : field.value.trim();
    if (mode === 'settings' && field.name === 'about.objectives') value = lines(value);
    if (mode === 'settings' && field.name === 'about.affiliations') value = parseAffiliations(value);
    if (mode === 'executive' && ['achievements', 'responsibilities'].includes(field.name)) value = lines(value);
    if (mode === 'event' && field.name === 'sampleImages') value = parseSampleImages(value);
    setPath(result, field.name, value);
  }
  return result;
}

function fillForm(form, record, mode) {
  for (const field of form.elements) {
    if (!field.name) continue;
    let value = getPath(record, field.name);
    if (field.type === 'checkbox') {
      field.checked = Boolean(value);
      continue;
    }
    if (mode === 'settings' && field.name === 'about.objectives') value = (value || []).join('\n');
    if (mode === 'settings' && field.name === 'about.affiliations') {
      value = (value || []).map((item) => `${item.label} | ${item.url}`).join('\n');
    }
    if (mode === 'executive' && ['achievements', 'responsibilities'].includes(field.name)) {
      value = (value || []).join('\n');
    }
    if (mode === 'event' && field.name === 'sampleImages') {
      value = (value || []).map((item) => `${item.url}${item.alt ? ` | ${item.alt}` : ''}`).join('\n');
    }
    if (mode === 'event' && field.name === 'eventDate' && value) value = String(value).slice(0, 10);
    field.value = value || '';
  }
}

function activateTab(panelId) {
  document.querySelectorAll('.welcome-tabs [role="tab"]').forEach((tab) => {
    const active = tab.dataset.panel === panelId;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('[role="tabpanel"]').forEach((panel) => {
    panel.hidden = panel.id !== panelId;
  });
}

function personLabel(person) {
  return person ? (person.name || person.email || person.id) : '—';
}

function dateLabel(value) {
  return value ? new Date(value).toLocaleString() : '—';
}

function renderSettingsStatus(settings) {
  const status = settings.publicationStatus || 'draft';
  document.getElementById('publicationStatus').textContent =
    status === 'published' && settings.hasUnpublishedChanges
      ? 'published · newer draft changes are not public'
      : status;
  document.getElementById('updatedAt').textContent = dateLabel(settings.updatedAt);
  document.getElementById('updatedBy').textContent = personLabel(settings.updatedBy);
  document.getElementById('publishedAt').textContent = dateLabel(settings.publishedAt);
  document.getElementById('publishedBy').textContent = personLabel(settings.publishedBy);
}

function makeRecordRow(title, detail, status, editHandler, deleteHandler) {
  const row = document.createElement('article');
  row.className = 'welcome-record';
  const info = document.createElement('div');
  const heading = document.createElement('h3');
  heading.textContent = title;
  const description = document.createElement('p');
  description.className = 'muted small';
  description.textContent = `${detail || ''}${detail && status ? ' · ' : ''}${status || ''}`;
  info.append(heading, description);
  const actions = document.createElement('div');
  actions.className = 'welcome-record-actions';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'quiet';
  edit.textContent = 'Edit';
  edit.addEventListener('click', editHandler);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'quiet';
  remove.textContent = 'Delete';
  remove.addEventListener('click', deleteHandler);
  actions.append(edit, remove);
  row.append(info, actions);
  return row;
}

function renderExecutives() {
  const list = document.getElementById('executiveRows');
  list.replaceChildren();
  if (!executives.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No executive profiles have been added.';
    list.append(empty);
    return;
  }
  executives.forEach((executive) => {
    const status = `${executive.isActive ? 'Active' : 'Inactive'} · ${executive.isPublished ? 'Published' : 'Draft'}`;
    list.append(makeRecordRow(
      `${executive.fullName} — ${executive.position}`,
      `Order ${executive.displayOrder}`,
      status,
      () => {
        fillForm(executiveForm, executive, 'executive');
        executiveForm.dataset.id = executive.id;
        activateTab('panel-executives');
        executiveForm.querySelector('[name="fullName"]').focus();
      },
      async () => {
        if (!window.confirm(`Delete ${executive.fullName}'s profile?`)) return;
        try {
          await api(`${EXECUTIVES_URL}/${encodeURIComponent(executive.id)}`, { method: 'DELETE' });
          await loadExecutives();
          setMessage('Executive profile deleted.', 'ok');
        } catch (error) { setMessage(error.message, 'err'); }
      },
    ));
  });
}

function renderEvents() {
  const list = document.getElementById('eventRows');
  list.replaceChildren();
  if (!events.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No events have been added.';
    list.append(empty);
    return;
  }
  events.forEach((event) => {
    const status = event.isPublished ? 'Published' : 'Draft';
    list.append(makeRecordRow(
      event.title,
      [event.eventDate ? new Date(event.eventDate).toLocaleDateString() : 'Date not set', event.location].filter(Boolean).join(' · '),
      status,
      () => {
        fillForm(eventForm, event, 'event');
        eventForm.dataset.id = event.id;
        activateTab('panel-events');
        eventForm.querySelector('[name="title"]').focus();
      },
      async () => {
        if (!window.confirm(`Delete the event “${event.title}”?`)) return;
        try {
          await api(`${EVENTS_URL}/${encodeURIComponent(event.id)}`, { method: 'DELETE' });
          await loadEvents();
          setMessage('Event deleted.', 'ok');
        } catch (error) { setMessage(error.message, 'err'); }
      },
    ));
  });
}

const contentForm = document.getElementById('contentForm');
const executiveForm = document.getElementById('executiveForm');
const eventForm = document.getElementById('eventForm');

async function loadSettings() {
  const settings = await api(SETTINGS_URL);
  draft = settings.draft;
  fillForm(contentForm, draft, 'settings');
  renderSettingsStatus(settings);
}

async function loadExecutives() {
  ({ executives } = await api(EXECUTIVES_URL));
  renderExecutives();
}

async function loadEvents() {
  ({ events } = await api(EVENTS_URL));
  renderEvents();
}

async function saveDraft() {
  const next = collectForm(contentForm, 'settings');
  const settings = await api(SETTINGS_URL, { method: 'PUT', body: next });
  draft = settings.draft;
  renderSettingsStatus(settings);
  setMessage('Draft saved. It is not public until you publish it.', 'ok');
}

document.querySelectorAll('.welcome-tabs [role="tab"]').forEach((tab) => {
  tab.addEventListener('click', () => activateTab(tab.dataset.panel));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll('.welcome-tabs [role="tab"]')];
    const index = tabs.indexOf(tab);
    const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    next.focus();
    activateTab(next.dataset.panel);
  });
});

contentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  try { await saveDraft(); } catch (error) { setMessage(error.message, 'err'); }
});
document.getElementById('saveDraft').addEventListener('click', async () => {
  try { await saveDraft(); } catch (error) { setMessage(error.message, 'err'); }
});
document.getElementById('publishPage').addEventListener('click', async () => {
  try {
    const settings = await api(`${SETTINGS_URL}/publish`, { method: 'POST' });
    renderSettingsStatus(settings);
    setMessage('Welcome page published.', 'ok');
  } catch (error) { setMessage(error.message, 'err'); }
});
document.getElementById('unpublishPage').addEventListener('click', async () => {
  if (!window.confirm('Unpublish the public welcome page?')) return;
  try {
    const settings = await api(`${SETTINGS_URL}/unpublish`, { method: 'POST' });
    renderSettingsStatus(settings);
    setMessage('Welcome page is unpublished.', 'ok');
  } catch (error) { setMessage(error.message, 'err'); }
});

function resetExecutiveForm() {
  executiveForm.reset();
  delete executiveForm.dataset.id;
  executiveForm.querySelector('[name="isActive"]').checked = true;
  executiveForm.querySelector('[name="isPublished"]').checked = false;
}

function resetEventForm() {
  eventForm.reset();
  delete eventForm.dataset.id;
  eventForm.querySelector('[name="isPublished"]').checked = false;
}

document.getElementById('resetExecutive').addEventListener('click', resetExecutiveForm);
document.getElementById('resetEvent').addEventListener('click', resetEventForm);

executiveForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = executiveForm.dataset.id;
  try {
    await api(id ? `${EXECUTIVES_URL}/${encodeURIComponent(id)}` : EXECUTIVES_URL, {
      method: id ? 'PUT' : 'POST',
      body: collectForm(executiveForm, 'executive'),
    });
    resetExecutiveForm();
    await loadExecutives();
    setMessage(id ? 'Executive profile updated.' : 'Executive profile created.', 'ok');
  } catch (error) { setMessage(error.message, 'err'); }
});

eventForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = eventForm.dataset.id;
  try {
    await api(id ? `${EVENTS_URL}/${encodeURIComponent(id)}` : EVENTS_URL, {
      method: id ? 'PUT' : 'POST',
      body: collectForm(eventForm, 'event'),
    });
    resetEventForm();
    await loadEvents();
    setMessage(id ? 'Event updated.' : 'Event created.', 'ok');
  } catch (error) { setMessage(error.message, 'err'); }
});

Promise.all([loadSettings(), loadExecutives(), loadEvents()])
  .catch((error) => {
    if (error.status === 401 || error.status === 403) location.href = '/admin/login.html';
    else setMessage(error.message, 'err');
  });
