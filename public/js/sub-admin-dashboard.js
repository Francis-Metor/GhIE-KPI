const schoolHeading = document.getElementById('assignedSchoolName');
const memberRows = document.getElementById('memberRows');
const memberListMsg = document.getElementById('memberListMsg');
const searchForm = document.getElementById('memberSearchForm');
const memberEditDialog = document.getElementById('memberEditDialog');
const memberEditForm = document.getElementById('memberEditForm');
const memberEditMsg = document.getElementById('memberEditMsg');
const memberExportForm = document.getElementById('memberExportForm');
const memberExportMsg = document.getElementById('memberExportMsg');
const paymentSettingsForm = document.getElementById('paymentSettingsForm');
const paymentSettingsMsg = document.getElementById('paymentSettingsMsg');
const paymentSettingsUpdatedAt = document.getElementById('paymentSettingsUpdatedAt');
const pageSummary = document.getElementById('pageSummary');
const pageSize = 25;
let currentPage = 1;
let membersById = new Map();

function showMessage(message, isError = false) {
  memberListMsg.className = `msg ${isError ? 'err' : ''}`;
  memberListMsg.textContent = message;
}

function showExportMessage(message, isError = false) {
  memberExportMsg.className = `msg ${isError ? 'err' : ''}`;
  memberExportMsg.textContent = message;
}

function showPaymentSettingsMessage(message, isError = false) {
  paymentSettingsMsg.className = `msg ${isError ? 'err' : ''}`;
  paymentSettingsMsg.textContent = message;
}

function displayPaymentSettings(settings) {
  paymentSettingsForm.elements.maleFee.value = settings.maleFee;
  paymentSettingsForm.elements.femaleFee.value = settings.femaleFee;
  const updatedAt = settings.updatedAt ? new Date(settings.updatedAt) : null;
  const timestamp = updatedAt && !Number.isNaN(updatedAt.getTime())
    ? updatedAt.toLocaleString()
    : 'Not updated yet';
  paymentSettingsUpdatedAt.textContent = `Last updated: ${timestamp}`;
}

async function loadPaymentSettings() {
  try {
    const settings = await api('/api/admin/fee-settings');
    displayPaymentSettings(settings);
    showPaymentSettingsMessage('');
  } catch (error) {
    showPaymentSettingsMessage(error.message, true);
    if (error.status === 401) location.href = '/admin/login.html';
    if (error.status === 403) location.href = '/admin/index.html';
  }
}

paymentSettingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const saveButton = paymentSettingsForm.querySelector('button[type="submit"]');
  saveButton.disabled = true;
  showPaymentSettingsMessage('Saving payment settings…');
  try {
    const settings = await api('/api/admin/fee-settings', {
      method: 'PUT',
      body: {
        maleFee: paymentSettingsForm.elements.maleFee.value,
        femaleFee: paymentSettingsForm.elements.femaleFee.value,
      },
    });
    displayPaymentSettings(settings);
    showPaymentSettingsMessage('Payment settings saved.');
  } catch (error) {
    showPaymentSettingsMessage(error.message, true);
    if (error.status === 401) location.href = '/admin/login.html';
    if (error.status === 403) location.href = '/admin/index.html';
  } finally {
    saveButton.disabled = false;
  }
});

memberExportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formData = new FormData(memberExportForm);
  const columns = formData.getAll('columns');
  if (!columns.length) {
    showExportMessage('Select at least one column to export.', true);
    return;
  }

  const params = new URLSearchParams();
  for (const field of ['from', 'to']) {
    const value = formData.get(field);
    if (value) params.set(field, value);
  }
  for (const column of columns) params.append('columns', column);

  const submitButton = memberExportForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  showExportMessage('Preparing your export…');
  try {
    const response = await fetch(`/api/admin/export-members?${params}`, {
      credentials: 'same-origin',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const error = new Error(data.error || 'Member export could not be generated.');
      error.status = response.status;
      throw error;
    }

    const blob = await response.blob();
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = 'clubpoint-members.csv';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    showExportMessage('Member export downloaded.');
  } catch (error) {
    showExportMessage(error.message, true);
    if (error.status === 401) location.href = '/admin/login.html';
    if (error.status === 403) location.href = '/admin/index.html';
  } finally {
    submitButton.disabled = false;
  }
});

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function renderMember(member) {
  const photo = member.profileImageUrl
    ? `<img class="member-thumb" src="${esc(member.profileImageUrl)}" loading="lazy" decoding="async" alt="${esc(member.fullName)}" />`
    : '<span class="member-photo-placeholder" aria-label="No photo">—</span>';
  const points = Number(member.points);
  return `<tr>
    <td>${photo}</td>
    <td>${esc(member.fullName)}</td>
    <td>${esc(member.email)}</td>
    <td>${esc(member.memberId)}</td>
    <td>${Number.isFinite(points) ? points.toFixed(2) : '0.00'}</td>
    <td>${esc(formatDate(member.createdAt))}</td>
    <td><button type="button" class="quiet edit-member" data-member-id="${esc(member.id)}">Edit</button></td>
  </tr>`;
}

async function loadMembers() {
  const params = new URLSearchParams({
    page: String(currentPage),
    limit: String(pageSize),
  });
  const search = searchForm.elements.search.value.trim();
  if (search) params.set('search', search);

  showMessage('');
  memberRows.innerHTML = '<tr><td colspan="6" class="muted">Loading members…</td></tr>';
  try {
    const result = await api(`/api/admin/members?${params}`);
    membersById = new Map(result.members.map((member) => [member.id, member]));
    memberRows.innerHTML = result.members.map(renderMember).join('')
      || '<tr><td colspan="7" class="muted">No members found.</td></tr>';
    const pages = Math.max(1, result.pagination.pages);
    pageSummary.textContent =
      `Page ${result.pagination.page} of ${pages} · ${result.pagination.total} members`;
    document.getElementById('previousPage').disabled = result.pagination.page <= 1;
    document.getElementById('nextPage').disabled = result.pagination.page >= result.pagination.pages;
    return true;
  } catch (error) {
    membersById = new Map();
    memberRows.innerHTML = '<tr><td colspan="7" class="muted">Member list could not be loaded.</td></tr>';
    pageSummary.textContent = '';
    showMessage(error.message, true);
    if (error.status === 401) location.href = '/admin/login.html';
    if (error.status === 403) location.href = '/admin/index.html';
    return false;
  }
}

memberRows.addEventListener('click', (event) => {
  const button = event.target.closest('.edit-member');
  if (!button) return;
  const member = membersById.get(button.dataset.memberId);
  if (!member) return;
  memberEditForm.elements.id.value = member.id;
  memberEditForm.elements.name.value = member.fullName || '';
  memberEditForm.elements.email.value = member.email || '';
  memberEditForm.elements.gender.value = member.gender || '';
  memberEditForm.elements.referenceNumber.value = member.memberId || '';
  memberEditForm.elements.department.value = member.department || '';
  memberEditMsg.textContent = '';
  memberEditMsg.className = 'msg';
  memberEditDialog.showModal();
});

document.getElementById('cancelMemberEdit').addEventListener('click', () => memberEditDialog.close());

memberEditForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const memberId = memberEditForm.elements.id.value;
  const body = Object.fromEntries(new FormData(memberEditForm));
  delete body.id;
  const saveButton = memberEditForm.querySelector('button[type="submit"]');
  saveButton.disabled = true;
  memberEditMsg.className = 'msg';
  memberEditMsg.textContent = 'Saving member…';
  try {
    await api(`/api/admin/members/${encodeURIComponent(memberId)}`, {
      method: 'PATCH',
      body,
    });
    memberEditDialog.close();
    if (await loadMembers()) showMessage('Member updated.');
  } catch (error) {
    memberEditMsg.className = 'msg err';
    memberEditMsg.textContent = error.message || 'Member could not be updated.';
  } finally {
    saveButton.disabled = false;
  }
});

document.getElementById('signOut').addEventListener('click', () => signOut('/admin/login.html'));
searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  currentPage = 1;
  loadMembers();
});
document.getElementById('previousPage').addEventListener('click', () => {
  currentPage = Math.max(1, currentPage - 1);
  loadMembers();
});
document.getElementById('nextPage').addEventListener('click', () => {
  currentPage += 1;
  loadMembers();
});

(async () => {
  try {
    const { user } = await api('/api/auth/me');
    if (user?.role !== 'admin') {
      location.href = '/admin/login.html';
      return;
    }
    if ((user.adminRole || 'super') !== 'sub') {
      location.href = '/admin/index.html';
      return;
    }
    if (!user.assignedSchoolName) {
      throw new Error('Your assigned school could not be loaded.');
    }
    schoolHeading.textContent = user.assignedSchoolName;
    await Promise.all([loadMembers(), loadPaymentSettings()]);
  } catch (error) {
    showMessage(error.message, true);
    if (error.status === 401) location.href = '/admin/login.html';
  }
})();
