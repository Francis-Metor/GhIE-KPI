const importMsg = document.getElementById('importMsg');
const importSay = (text, ok) => { importMsg.className = `msg ${ok ? 'ok' : 'err'}`; importMsg.textContent = text; };
const memberListMsg = document.getElementById('memberListMsg');
const editForm = document.getElementById('memberEditForm');
const editMsg = document.getElementById('memberEditMsg');
const institutionLabel = document.createElement('label');
institutionLabel.textContent = 'Institution';
const institutionSelect = document.createElement('select');
institutionSelect.name = 'school';
institutionSelect.required = true;
institutionLabel.append(institutionSelect);
editForm.elements.department.parentElement.after(institutionLabel);
const memberHeader = document.querySelector('#memberRows').closest('table').querySelector('thead tr');
const institutionHeader = document.createElement('th');
institutionHeader.textContent = 'Institution';
memberHeader.insertBefore(institutionHeader, memberHeader.children[3]);
let page = 1;
let pages = 1;
let editedProfileImageUrl = '';

const say = (element, text, ok) => { element.className = `msg ${ok ? 'ok' : 'err'}`; element.textContent = text; };

async function loadColumns() {
  const { columns } = await api('/api/admin/members/import/columns');
  const memberColumns = document.getElementById('memberColumns');
  memberColumns.innerHTML = columns.map((column) => `<span class="column-chip">${esc(column.label)}${column.required ? ' <strong>(required)</strong>' : ''}</span>`).join('');
  const schoolNote = document.createElement('p');
  schoolNote.className = 'muted small';
  schoolNote.textContent = 'Institution values must exactly match an institution name. For legacy spreadsheet uploads, the School column is accepted as an alias.';
  memberColumns.after(schoolNote);
}

async function loadInstitutions() {
  const { schools: institutions } = await api('/api/admin/schools?includeInactive=true');
  institutionSelect.innerHTML = '<option value="">Select an institution</option>' +
    institutions.map((institution) => `<option value="${esc(institution._id)}">${esc(institution.name)}${institution.active ? '' : ' (inactive)'}</option>`).join('');
}

async function loadMembers() {
  const form = document.getElementById('memberSearchForm');
  const params = new URLSearchParams({ search: form.elements.search.value, status: form.elements.status.value, page, limit: 25 });
  try {
    const result = await api(`/api/admin/members?${params}`);
    pages = result.pagination.pages || 1;
    document.getElementById('memberPage').textContent = `Page ${result.pagination.page} of ${pages} (${result.pagination.total} members)`;
    document.getElementById('previousMembers').disabled = page <= 1;
    document.getElementById('nextMembers').disabled = page >= pages;
    document.getElementById('memberRows').innerHTML = result.members.map((member) => `<tr><td>${esc(member.memberId)}</td><td>${esc(member.fullName)}</td><td>${esc(member.department || '—')}</td><td>${esc(member.schoolName || '—')}</td><td>${esc(member.memberType || 'executive')}</td><td>${esc(member.email || '—')}</td><td>${esc(member.phone || '—')}</td><td><span class="pill ${member.status === 'active' ? '' : 'off'}">${esc(member.status)}</span></td><td><button type="button" class="quiet edit-member" data-member-id="${esc(member.id)}">Edit</button></td></tr>`).join('') || '<tr><td colspan="9" class="muted">No members found.</td></tr>';
    document.querySelectorAll('.edit-member').forEach((button) => button.addEventListener('click', () => openEditor(result.members.find((member) => member.id === button.dataset.memberId))));
    say(memberListMsg, '', true);
  } catch (error) { say(memberListMsg, error.message, false); }
}

function openEditor(member) {
  if (!member) return;
  document.getElementById('memberEditor').hidden = false;
  Object.entries(member).forEach(([key, value]) => {
    if (editForm.elements[key]) editForm.elements[key].value = value || '';
  });
  editForm.elements.id.value = member.id;
  editedProfileImageUrl = '';
  const preview = document.getElementById('memberPhotoPreview');
  preview.src = member.profileImageUrl || '';
  preview.hidden = !member.profileImageUrl;
  editForm.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function resizePassportPhoto(file) {
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('The profile photo could not be read.'));
      image.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('The profile photo could not be read.'));
    reader.readAsDataURL(file);
  });
  const width = 800;
  const height = 1000;
  const sourceRatio = source.naturalWidth / source.naturalHeight;
  let sx = 0;
  let sy = 0;
  let sw = source.naturalWidth;
  let sh = source.naturalHeight;
  if (sourceRatio > 0.8) {
    sw = source.naturalHeight * 0.8;
    sx = (source.naturalWidth - sw) / 2;
  } else if (sourceRatio < 0.8) {
    sh = source.naturalWidth / 0.8;
    sy = (source.naturalHeight - sh) / 2;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', 0.92);
}

editForm.elements.profilePhoto.addEventListener('change', async () => {
  const file = editForm.elements.profilePhoto.files[0];
  const preview = document.getElementById('memberPhotoPreview');
  editedProfileImageUrl = '';
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    say(editMsg, 'Choose a JPEG, PNG or WebP profile photo.', false);
    editForm.elements.profilePhoto.value = '';
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    say(editMsg, 'Profile photo must be smaller than 2 MB.', false);
    editForm.elements.profilePhoto.value = '';
    return;
  }
  try {
    editedProfileImageUrl = await resizePassportPhoto(file);
    preview.src = editedProfileImageUrl;
    preview.hidden = false;
    editForm.elements.profileImageUrl.value = editedProfileImageUrl;
    say(editMsg, 'Profile photo resized to 4:5.', true);
  } catch (error) {
    say(editMsg, error.message, false);
  }
});

document.getElementById('memberSearchForm').addEventListener('submit', (event) => { event.preventDefault(); page = 1; loadMembers(); });
document.getElementById('previousMembers').addEventListener('click', () => { if (page > 1) { page -= 1; loadMembers(); } });
document.getElementById('nextMembers').addEventListener('click', () => { if (page < pages) { page += 1; loadMembers(); } });
document.getElementById('cancelMemberEdit').addEventListener('click', () => { document.getElementById('memberEditor').hidden = true; editForm.reset(); document.getElementById('memberPhotoPreview').hidden = true; editedProfileImageUrl = ''; });
editForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const id = editForm.elements.id.value;
  const body = Object.fromEntries(new FormData(editForm));
  delete body.id;
  delete body.profilePhoto;
  try {
    await api(`/api/admin/members/${encodeURIComponent(id)}`, { method: 'PATCH', body });
    say(editMsg, 'Member updated.', true);
    await loadMembers();
  } catch (error) { say(editMsg, error.message, false); }
});

document.getElementById('memberImportForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = document.getElementById('memberFile').files[0];
  if (!file) return;
  try {
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1] || ''); reader.onerror = () => reject(new Error('The selected file could not be read.')); reader.readAsDataURL(file); });
    const result = await api('/api/admin/members/import/upload', { method: 'POST', body: { fileName: file.name, data } });
    importSay(`Imported ${result.counts.totalRows} rows: ${result.counts.created} created and ${result.counts.updated} updated.`, true); event.target.reset(); loadMembers();
  } catch (err) { importSay(err.message, false); }
});

Promise.all([loadColumns(), loadInstitutions()])
  .then(loadMembers)
  .catch((err) => importSay(err.message, false));
