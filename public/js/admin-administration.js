const adminMsg = document.getElementById('msg');
const adminSay = (text, ok) => { adminMsg.className = `msg ${ok ? 'ok' : 'err'}`; adminMsg.textContent = text; };
const feeMsg = document.getElementById('feeMsg');
const feeSay = (text, ok) => { feeMsg.className = `msg ${ok ? 'ok' : 'err'}`; feeMsg.textContent = text; };

async function loadRegistrationFees() {
  const settings = await api('/api/admin/registration-fees');
  document.querySelector('#maleFeeForm [name=maleFee]').value = settings.maleFee;
  document.querySelector('#femaleFeeForm [name=femaleFee]').value = settings.femaleFee;
  document.getElementById('feesEnabled').checked = settings.isEnabled;
  const modified = settings.updatedAt ? new Date(settings.updatedAt).toLocaleString() : 'Not modified yet';
  const admin = settings.updatedBy ? `${settings.updatedBy.name} (${settings.updatedBy.email})` : 'System defaults';
  document.getElementById('feeUpdated').textContent = `Last modified: ${modified} by ${admin}.`;
}

for (const formId of ['maleFeeForm', 'femaleFeeForm']) {
  document.getElementById(formId).addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const field = form.elements[0].name;
    try {
      await api('/api/admin/registration-fees', {
        method: 'PUT',
        body: { [field]: form.elements[field].value },
      });
      feeSay('Registration fee updated.', true);
      await loadRegistrationFees();
    } catch (error) {
      feeSay(error.message, false);
    }
  });
}

document.getElementById('feeEnabledForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/admin/registration-fees', {
      method: 'PUT',
      body: { isEnabled: document.getElementById('feesEnabled').checked },
    });
    feeSay('Registration payment availability updated.', true);
    await loadRegistrationFees();
  } catch (error) {
    feeSay(error.message, false);
  }
});

async function loadAdmins() {
  const { admins, currentUserId } = await api('/api/admin/admins');
  document.getElementById('adminRows').innerHTML = admins.map((admin) => {
    const self = admin._id === currentUserId;
    const next = admin.status === 'active' ? 'disabled' : 'active';
    return `<tr><td>${esc(admin.displayName)}${self ? ' <span class="muted small">(you)</span>' : ''}</td><td>${esc(admin.email)}</td><td><span class="pill ${admin.status === 'active' ? '' : 'off'}">${esc(admin.status)}</span></td><td class="small muted">${admin.lastLoginAt ? new Date(admin.lastLoginAt).toLocaleString() : 'Never'}</td><td>${self ? '' : `<button class="quiet" data-id="${esc(admin._id)}" data-status="${next}">${next === 'disabled' ? 'Disable' : 'Enable'}</button>`}<button class="quiet" data-id="${esc(admin._id)}" data-reset="1">Reset reference</button></td></tr>`;
  }).join('');
}

let paymentPage = 1;
const paymentLimit = 20;
async function loadRegistrationPayments() {
  const form = document.getElementById('paymentFilterForm');
  const params = new URLSearchParams({ page: String(paymentPage), limit: String(paymentLimit) });
  if (form.elements.q.value.trim()) params.set('q', form.elements.q.value.trim());
  if (form.elements.status.value) params.set('status', form.elements.status.value);
  const result = await api(`/api/admin/registration-payments?${params}`);
  document.getElementById('registrationPaymentRows').innerHTML = result.payments.map((payment) => {
    const paid = payment.paymentDate ? new Date(payment.paymentDate).toLocaleString() : '—';
    return `<tr><td>${esc(payment.applicantName)}</td><td>${esc(payment.applicantEmail)}</td><td>${esc(payment.gender)}</td><td>${esc(payment.currency)} ${esc(payment.amount)}</td><td>${esc(payment.reference)}</td><td><span class="pill ${payment.status === 'success' ? '' : 'off'}">${esc(payment.status)}</span></td><td class="small muted">${esc(paid)}</td><td>${esc(payment.memberActivationStatus)}</td></tr>`;
  }).join('') || '<tr><td colspan="8" class="muted">No registration payments found.</td></tr>';
  document.getElementById('paymentsPage').textContent =
    `Page ${result.page} of ${Math.max(1, result.pages)} · ${result.total} payments`;
  document.getElementById('paymentsPrevious').disabled = result.page <= 1;
  document.getElementById('paymentsNext').disabled = result.page >= result.pages;
}

document.getElementById('paymentFilterForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  paymentPage = 1;
  try {
    await loadRegistrationPayments();
    document.getElementById('paymentListMsg').textContent = '';
  } catch (error) {
    document.getElementById('paymentListMsg').textContent = error.message;
  }
});
document.getElementById('paymentsPrevious').addEventListener('click', async () => {
  paymentPage = Math.max(1, paymentPage - 1);
  try { await loadRegistrationPayments(); } catch (error) {
    document.getElementById('paymentListMsg').textContent = error.message;
  }
});
document.getElementById('paymentsNext').addEventListener('click', async () => {
  paymentPage += 1;
  try { await loadRegistrationPayments(); } catch (error) {
    document.getElementById('paymentListMsg').textContent = error.message;
  }
});

document.getElementById('adminRows').addEventListener('click', async (event) => {
  const { id, status, reset } = event.target.dataset;
  if (!id) return;
  try {
    if (reset) { const reference = prompt('New reference number:'); if (!reference) return; await api(`/api/admin/admins/${id}/reference`, { method: 'PUT', body: { reference } }); adminSay('Reference updated.', true); }
    else { await api(`/api/admin/admins/${id}/status`, { method: 'PATCH', body: { status } }); adminSay('Administrator status updated.', true); }
    await loadAdmins();
  } catch (err) { adminSay(err.message, false); }
});
document.getElementById('addForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try { const form = event.target; await api('/api/admin/admins', { method: 'POST', body: Object.fromEntries(new FormData(form)) }); form.reset(); adminSay('Administrator added.', true); await loadAdmins(); } catch (err) { adminSay(err.message, false); }
});
loadAdmins().catch((err) => adminSay(err.message, false));
loadRegistrationFees().catch((err) => feeSay(err.message, false));
loadRegistrationPayments().catch((err) => {
  document.getElementById('paymentListMsg').textContent = err.message;
});
