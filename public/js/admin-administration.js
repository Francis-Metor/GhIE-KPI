const adminMsg = document.getElementById('msg');
const adminSay = (text, ok) => { adminMsg.className = `msg ${ok ? 'ok' : 'err'}`; adminMsg.textContent = text; };
const feeMsg = document.getElementById('feeMsg');
const feeSay = (text, ok) => { feeMsg.className = `msg ${ok ? 'ok' : 'err'}`; feeMsg.textContent = text; };
const schoolMsg = document.getElementById('schoolMsg');
const schoolSay = (text, ok) => { schoolMsg.className = `msg ${ok ? 'ok' : 'err'}`; schoolMsg.textContent = text; };
const subAdminPanel = document.getElementById('subAdminPanel');
const subAdminMsg = document.getElementById('subAdminMsg');
const subAdminSay = (text, ok) => {
  subAdminMsg.className = `msg ${ok ? 'ok' : 'err'}`;
  subAdminMsg.textContent = text;
};
let activeSubAdminSchools = [];
const payoutBankCache = new Map();

function payoutTypeForMethod(method) {
  return method === 'bank' ? 'ghipss' : 'mobile_money';
}

function normalizeGhanaMobileNumber(value) {
  const cleaned = value.replace(/[\s()-]/g, '');
  if (/^\+233\d{9}$/.test(cleaned)) return `0${cleaned.slice(4)}`;
  if (/^233\d{9}$/.test(cleaned)) return `0${cleaned.slice(3)}`;
  if (/^0\d{9}$/.test(cleaned)) return cleaned;
  throw new Error('Enter a valid Ghanaian mobile number, such as 0241234567.');
}

function maskedMobileNumber(number) {
  return number.length < 5 ? number : `${number.slice(0, 3)}••••${number.slice(-2)}`;
}

function selectedPayoutMethod(form) {
  return form.querySelector('input[name^="payoutMethod-"]:checked')?.value || 'bank';
}

async function fetchPayoutBanks(type) {
  if (!payoutBankCache.has(type)) {
    payoutBankCache.set(type, api(`/api/admin/payout-banks?type=${encodeURIComponent(type)}`)
      .then(({ banks }) => banks)
      .catch((error) => {
        payoutBankCache.delete(type);
        throw error;
      }));
  }
  return payoutBankCache.get(type);
}

function payoutMessage(form, text, state = '') {
  const message = form.querySelector('[data-payout-message]');
  message.className = state ? `msg ${state}` : 'msg';
  message.textContent = text;
}

function clearPayoutVerification(form, message = '') {
  form.dataset.verified = '';
  form.dataset.verifiedMethod = '';
  form.dataset.verifiedBankCode = '';
  form.dataset.verifiedAccountNumber = '';
  form.querySelector('[data-payout-save]').disabled = true;
  const preview = form.querySelector('[data-payout-preview]');
  preview.hidden = true;
  preview.querySelector('[data-resolved-name]').textContent = '';
  if (message) payoutMessage(form, message);
}

function configurePayoutForm(form) {
  const mobileMoney = selectedPayoutMethod(form) === 'mobile_money';
  form.querySelector('[data-bank-label]').textContent = mobileMoney
    ? 'Mobile money network'
    : 'Bank';
  form.querySelector('[data-account-label]').textContent = mobileMoney
    ? 'Mobile number'
    : 'Account number';
  form.querySelector('[data-payout-verify]').textContent = mobileMoney
    ? 'Review number'
    : 'Verify';
  form.querySelector('[data-preview-label]').textContent = mobileMoney
    ? 'Paystack recipient label:'
    : 'Resolved account name:';
  form.querySelector('[data-payout-method-help]').textContent = mobileMoney
    ? 'Paystack does not resolve mobile-money account names. The recipient will use the institution name; confirm the number with the institution before saving.'
    : 'Verify the bank account with Paystack before saving.';
}

async function loadPayoutBankOptions(form) {
  const method = selectedPayoutMethod(form);
  const type = payoutTypeForMethod(method);
  const select = form.elements.bankCode;
  const message = form.querySelector('[data-payout-message]');
  const selectionKey = method === 'bank' ? 'selectedBankCode' : 'selectedMobileMoneyCode';
  const savedCode = form.dataset[selectionKey] ||
    (form.dataset.savedMethod === method ? form.dataset.savedBankCode : '');
  configurePayoutForm(form);
  select.disabled = true;
  select.innerHTML = '<option value="">Loading options…</option>';
  message.textContent = 'Loading payout options…';
  message.className = 'msg muted';
  try {
    const banks = await fetchPayoutBanks(type);
    if (!form.isConnected || selectedPayoutMethod(form) !== method) return;
    const options = banks.filter((bank) => bank && bank.code !== undefined && typeof bank.name === 'string');
    select.innerHTML = `<option value="">Select ${method === 'bank' ? 'a bank' : 'a mobile money network'}</option>${
      options.map((bank) => `<option value="${esc(bank.code)}">${esc(bank.name)}</option>`).join('')
    }`;
    select.value = savedCode;
    select.disabled = options.length === 0;
    form.dataset.loadedBankMethod = method;
    form.dataset[selectionKey] = select.value;
    message.textContent = options.length ? '' : 'No payout options are currently available.';
    message.className = 'msg';
  } catch (error) {
    if (!form.isConnected || selectedPayoutMethod(form) !== method) return;
    select.innerHTML = '<option value="">Unable to load payout options</option>';
    message.textContent = error.message || 'Unable to load payout options.';
    message.className = 'msg err';
  }
}

function renderPayoutPanel(school) {
  const id = esc(school._id);
  const method = school.payoutMethod === 'mobile_money' ? 'mobile_money' : 'bank';
  const hasSavedPayout = method === 'mobile_money'
    ? Boolean(school.paystackTransferRecipientCode)
    : Boolean(school.accountName);
  const saved = hasSavedPayout
    ? method === 'mobile_money'
      ? `Paystack mobile-money recipient configured for ${esc(maskedMobileNumber(school.accountNumber || ''))}; recipient label: ${esc(school.name)}.${school.payoutVerifiedAt ? ` · Configured ${esc(new Date(school.payoutVerifiedAt).toLocaleString())}` : ''}`
      : `Saved account name: ${esc(school.accountName)}${school.payoutVerifiedAt ? ` · Verified ${esc(new Date(school.payoutVerifiedAt).toLocaleString())}` : ''}`
    : 'No payout account configured.';
  return `<tr class="institution-payout-detail"><td colspan="4">
    <section class="institution-payout-panel" id="payoutPanel-${id}" hidden>
      <h3>Payout setup: ${esc(school.name)}</h3>
      <form class="institution-payout-form" data-id="${id}"
        data-institution-name="${esc(school.name)}"
        data-saved-method="${method}" data-saved-bank-code="${esc(school.bankCode || '')}">
        <fieldset class="payout-method-options">
          <legend>Payout method</legend>
          <label><input type="radio" name="payoutMethod-${id}" value="bank"${method === 'bank' ? ' checked' : ''} /> Bank Account</label>
          <label><input type="radio" name="payoutMethod-${id}" value="mobile_money"${method === 'mobile_money' ? ' checked' : ''} /> Mobile Money</label>
        </fieldset>
        <div class="payout-fields">
          <label><span data-bank-label>${method === 'bank' ? 'Bank' : 'Mobile money network'}</span>
            <select name="bankCode" required disabled><option value="">Open payout setup to load options</option></select>
          </label>
          <label><span data-account-label>${method === 'mobile_money' ? 'Mobile number' : 'Account number'}</span><input name="accountNumber" value="${esc(school.accountNumber || '')}" maxlength="64" required autocomplete="off" /></label>
        </div>
        <p class="muted small" data-payout-method-help></p>
        <p class="muted small" data-payout-saved>${saved}</p>
        <div class="payout-actions">
          <button type="button" data-payout-verify>${method === 'mobile_money' ? 'Review number' : 'Verify'}</button>
          <button type="submit" data-payout-save disabled>Confirm &amp; Save</button>
        </div>
        <p class="payout-preview" data-payout-preview hidden><strong data-preview-label>Resolved account name:</strong><span data-resolved-name></span></p>
        <p class="msg" data-payout-message role="status" aria-live="polite"></p>
      </form>
    </section>
  </td></tr>`;
}

async function loadSchools() {
  const { schools } = await api('/api/admin/schools?includeInactive=true');
  document.getElementById('schoolRows').innerHTML = schools.map((school) => {
    const active = Boolean(school.active);
    const status = active ? 'active' : 'inactive';
    const action = active ? 'Deactivate' : 'Activate';
    const hasPayout = school.payoutMethod === 'mobile_money'
      ? Boolean(school.paystackTransferRecipientCode)
      : Boolean(school.accountName);
    const payoutSummary = hasPayout
      ? school.payoutMethod === 'mobile_money'
        ? `Mobile Money · ${school.bankCode} · ${maskedMobileNumber(school.accountNumber || '')}`
        : `Bank Account · ${school.accountName}`
      : 'Not configured';
    return `<tr>
      <td><form class="school-rename-form" data-id="${esc(school._id)}">
        <input name="name" value="${esc(school.name)}" required aria-label="Rename institution ${esc(school.name)}" />
        <button type="submit" class="quiet">Save</button>
      </form></td>
      <td><span class="pill ${active ? '' : 'off'}">${status}</span></td>
      <td><span data-payout-summary>${esc(payoutSummary)}</span></td>
      <td>
        <button type="button" class="quiet" data-payout-toggle="${esc(school._id)}" aria-expanded="false" aria-controls="payoutPanel-${esc(school._id)}">${hasPayout ? 'Edit payout' : 'Set up payout'}</button>
        <button type="button" class="quiet" data-school-toggle="1" data-id="${esc(school._id)}" data-active="${active}">${action}</button>
      </td>
    </tr>${renderPayoutPanel(school)}`;
  }).join('') || '<tr><td colspan="4" class="muted">No institutions have been added.</td></tr>';
  document.querySelectorAll('.institution-payout-form').forEach(configurePayoutForm);
  if (!subAdminPanel.hidden) {
    await loadActiveSubAdminSchools();
    await loadSubAdmins();
  }
}

function schoolOptions(selectedSchool = '') {
  const prompt = activeSubAdminSchools.length ? 'Choose an active school' : 'No active schools available';
  return `<option value="">${prompt}</option>${activeSubAdminSchools.map((school) =>
    `<option value="${esc(school._id)}"${String(school._id) === String(selectedSchool) ? ' selected' : ''}>${esc(school.name)}</option>`
  ).join('')}`;
}

async function loadActiveSubAdminSchools() {
  const { schools } = await api('/api/admin/schools');
  activeSubAdminSchools = schools;
  document.getElementById('subAdminSchool').innerHTML = schoolOptions();
  document.getElementById('subAdminCreateButton').disabled = schools.length === 0;
}

async function loadSubAdmins() {
  const { subAdmins } = await api('/api/admin/sub-admins');
  document.getElementById('subAdminRows').innerHTML = subAdmins.map((subAdmin) => {
    const active = subAdmin.status === 'active';
    const school = subAdmin.assignedSchool;
    return `<tr>
      <td>${esc(subAdmin.email)}</td>
      <td>${esc(school?.name || 'Unknown school')}</td>
      <td><span class="pill ${active ? '' : 'off'}">${esc(subAdmin.status)}</span></td>
      <td><form class="sub-admin-reassign-form" data-id="${esc(subAdmin._id)}">
        <select name="assignedSchool" required aria-label="Reassign ${esc(subAdmin.email)}">${schoolOptions(school?._id)}</select>
        <button type="submit" class="quiet">Reassign</button>
      </form></td>
      <td><button type="button" class="quiet" data-sub-admin-deactivate="${esc(subAdmin._id)}"${active ? '' : ' disabled'}>Deactivate</button></td>
    </tr>`;
  }).join('') || '<tr><td colspan="5" class="muted">No sub-admins have been created.</td></tr>';
}

document.getElementById('schoolAddForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api('/api/admin/schools', { method: 'POST', body: { name: new FormData(form).get('name') } });
    form.reset();
    schoolSay('Institution added.', true);
    await loadSchools();
  } catch (error) {
    schoolSay(error.message, false);
  }
});

document.getElementById('schoolRows').addEventListener('submit', async (event) => {
  if (!event.target.matches('.school-rename-form')) return;
  event.preventDefault();
  const form = event.target;
  try {
    await api(`/api/admin/schools/${encodeURIComponent(form.dataset.id)}`, {
      method: 'PATCH',
      body: { name: new FormData(form).get('name') },
    });
    schoolSay('Institution name updated.', true);
    await loadSchools();
  } catch (error) {
    schoolSay(error.message, false);
  }
});

document.getElementById('schoolRows').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-school-toggle]');
  if (!button) return;
  try {
    await api(`/api/admin/schools/${encodeURIComponent(button.dataset.id)}`, {
      method: 'PATCH',
      body: { active: button.dataset.active !== 'true' },
    });
    schoolSay(`Institution ${button.dataset.active === 'true' ? 'deactivated' : 'activated'}.`, true);
    await loadSchools();
  } catch (error) {
    schoolSay(error.message, false);
  }
});

document.getElementById('schoolRows').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-payout-toggle]');
  if (!button) return;
  const panel = document.getElementById(`payoutPanel-${button.dataset.payoutToggle}`);
  const form = panel.querySelector('.institution-payout-form');
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden && form.dataset.loadedBankMethod !== selectedPayoutMethod(form)) {
    await loadPayoutBankOptions(form);
  }
});

document.getElementById('schoolRows').addEventListener('change', (event) => {
  const form = event.target.closest('.institution-payout-form');
  if (!form) return;
  if (event.target.matches('input[type="radio"][name^="payoutMethod-"]')) {
    const previousMethod = form.dataset.loadedBankMethod;
    if (previousMethod) {
      const previousKey = previousMethod === 'bank' ? 'selectedBankCode' : 'selectedMobileMoneyCode';
      form.dataset[previousKey] = form.elements.bankCode.value;
    }
    configurePayoutForm(form);
    clearPayoutVerification(form, 'Review or verify the selected payout details before saving.');
    loadPayoutBankOptions(form);
    return;
  }
  if (event.target.matches('select[name="bankCode"]')) {
    const method = selectedPayoutMethod(form);
    const key = method === 'bank' ? 'selectedBankCode' : 'selectedMobileMoneyCode';
    form.dataset[key] = event.target.value;
    clearPayoutVerification(form, 'Verify the selected payout details before saving.');
  }
});

document.getElementById('schoolRows').addEventListener('input', (event) => {
  const form = event.target.closest('.institution-payout-form');
  if (!form || !event.target.matches('input[name="accountNumber"]')) return;
  clearPayoutVerification(form, 'Verify the updated account number before saving.');
});

document.getElementById('schoolRows').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-payout-verify]');
  if (!button) return;
  const form = button.closest('.institution-payout-form');
  const method = selectedPayoutMethod(form);
  const bankCode = form.elements.bankCode.value;
  let accountNumber = form.elements.accountNumber.value.trim();
  if (!bankCode || !accountNumber) {
    payoutMessage(form, 'Select a bank or mobile money network and enter an account number.', 'err');
    return;
  }

  if (method === 'mobile_money') {
    try {
      accountNumber = normalizeGhanaMobileNumber(accountNumber);
      form.elements.accountNumber.value = accountNumber;
    } catch (error) {
      payoutMessage(form, error.message, 'err');
      return;
    }
  }
  clearPayoutVerification(form);
  payoutMessage(form, method === 'bank' ? 'Verifying bank account details…' : 'Checking mobile number format…');
  button.disabled = true;
  try {
    const result = method === 'bank'
      ? await api(
        `/api/admin/institutions/${encodeURIComponent(form.dataset.id)}/resolve-account?${
          new URLSearchParams({ bankCode, accountNumber })
        }`
      )
      : { account_name: form.dataset.institutionName };
    if (selectedPayoutMethod(form) !== method ||
        form.elements.bankCode.value !== bankCode ||
        form.elements.accountNumber.value.trim() !== accountNumber) {
      payoutMessage(form, 'Payout details changed during review. Review them again.', 'err');
      return;
    }
    if (typeof result.account_name !== 'string' || !result.account_name.trim()) {
      throw new Error('Paystack did not return a resolved account name.');
    }
    const preview = form.querySelector('[data-payout-preview]');
    preview.querySelector('[data-resolved-name]').textContent = result.account_name;
    preview.hidden = false;
    form.dataset.verified = 'true';
    form.dataset.verifiedMethod = method;
    form.dataset.verifiedBankCode = bankCode;
    form.dataset.verifiedAccountNumber = accountNumber;
    form.querySelector('[data-payout-save]').disabled = false;
    payoutMessage(
      form,
      method === 'bank'
        ? 'Review the resolved account name, then confirm to save.'
        : 'Paystack does not verify the mobile-money account holder name. Confirm the number with the institution, then save to create its transfer recipient.',
      'ok'
    );
  } catch (error) {
    payoutMessage(form, error.message || 'Unable to verify this account.', 'err');
  } finally {
    button.disabled = false;
  }
});

document.getElementById('schoolRows').addEventListener('submit', async (event) => {
  if (!event.target.matches('.institution-payout-form')) return;
  event.preventDefault();
  const form = event.target;
  const payoutMethod = selectedPayoutMethod(form);
  const bankCode = form.elements.bankCode.value;
  const accountNumber = form.elements.accountNumber.value.trim();
  const verified = form.dataset.verified === 'true' &&
    form.dataset.verifiedMethod === payoutMethod &&
    form.dataset.verifiedBankCode === bankCode &&
    form.dataset.verifiedAccountNumber === accountNumber;
  if (!verified) {
    clearPayoutVerification(form, 'Verify the current payout details before saving.');
    return;
  }

  const controls = Array.from(form.querySelectorAll('input, select, button'));
  const disabledStates = controls.map((control) => control.disabled);
  controls.forEach((control) => { control.disabled = true; });
  payoutMessage(
    form,
    payoutMethod === 'bank' ? 'Saving verified bank details…' : 'Creating the Paystack mobile-money recipient…'
  );
  try {
    const { institution } = await api(
      `/api/admin/institutions/${encodeURIComponent(form.dataset.id)}/payout`,
      { method: 'PUT', body: { payoutMethod, bankCode, accountNumber } }
    );
    const resolvedName = String(institution.accountName || '');
    form.elements.accountNumber.value = institution.accountNumber;
    const verifiedAt = institution.payoutVerifiedAt
      ? new Date(institution.payoutVerifiedAt).toLocaleString()
      : '';
    form.dataset.savedMethod = institution.payoutMethod;
    form.dataset.savedBankCode = institution.bankCode;
    form.dataset[institution.payoutMethod === 'bank' ? 'selectedBankCode' : 'selectedMobileMoneyCode'] =
      institution.bankCode;
    form.dataset.verified = '';
    form.dataset.verifiedMethod = '';
    form.dataset.verifiedBankCode = '';
    form.dataset.verifiedAccountNumber = '';
    form.querySelector('[data-payout-preview]').hidden = false;
    if (payoutMethod === 'mobile_money') {
      const recipientLabel = form.dataset.institutionName;
      form.querySelector('[data-preview-label]').textContent = 'Paystack recipient label:';
      form.querySelector('[data-resolved-name]').textContent = recipientLabel;
      form.querySelector('[data-payout-saved]').textContent =
        `Paystack mobile-money recipient configured for ${maskedMobileNumber(institution.accountNumber)}; recipient label: ${recipientLabel}. Account holder name is not verified.${verifiedAt ? ` · Configured ${verifiedAt}` : ''}`;
    } else {
      form.querySelector('[data-preview-label]').textContent = 'Resolved account name:';
      form.querySelector('[data-resolved-name]').textContent = resolvedName;
      form.querySelector('[data-payout-saved]').textContent =
        `Saved account name: ${resolvedName}${verifiedAt ? ` · Verified ${verifiedAt}` : ''}`;
    }
    const summary = form.closest('.institution-payout-detail')
      .previousElementSibling.querySelector('[data-payout-summary]');
    summary.textContent = payoutMethod === 'mobile_money'
      ? `Mobile Money · ${institution.bankCode} · ${maskedMobileNumber(institution.accountNumber)}`
      : `Bank Account · ${resolvedName}`;
    form.closest('.institution-payout-detail').previousElementSibling
      .querySelector('[data-payout-toggle]').textContent = 'Edit payout';
    payoutMessage(
      form,
      payoutMethod === 'bank' ? 'Verified bank payout details saved.' : 'Mobile-money transfer recipient saved.',
      'ok'
    );
  } catch (error) {
    payoutMessage(form, error.message || 'Unable to save payout details.', 'err');
  } finally {
    controls.forEach((control, index) => {
      control.disabled = disabledStates[index];
    });
    if (form.dataset.verified !== 'true') form.querySelector('[data-payout-save]').disabled = true;
  }
});

document.getElementById('subAdminAddForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  try {
    await api('/api/admin/sub-admins', {
      method: 'POST',
      body: {
        email: values.email,
        reference: values.reference,
        assignedSchool: values.assignedSchool,
      },
    });
    form.reset();
    subAdminSay('Sub-admin created.', true);
    await loadSubAdmins();
  } catch (error) {
    subAdminSay(error.message, false);
  }
});

document.getElementById('subAdminRows').addEventListener('submit', async (event) => {
  if (!event.target.matches('.sub-admin-reassign-form')) return;
  event.preventDefault();
  const form = event.target;
  try {
    await api(`/api/admin/sub-admins/${encodeURIComponent(form.dataset.id)}`, {
      method: 'PATCH',
      body: { assignedSchool: new FormData(form).get('assignedSchool') },
    });
    subAdminSay('Sub-admin school assignment updated.', true);
    await loadSubAdmins();
  } catch (error) {
    subAdminSay(error.message, false);
  }
});

document.getElementById('subAdminRows').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-sub-admin-deactivate]');
  if (!button) return;
  try {
    await api(`/api/admin/sub-admins/${encodeURIComponent(button.dataset.subAdminDeactivate)}`, {
      method: 'PATCH',
      body: { status: 'disabled' },
    });
    subAdminSay('Sub-admin deactivated.', true);
    await loadSubAdmins();
  } catch (error) {
    subAdminSay(error.message, false);
  }
});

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
    const payoutStatus = payment.institutionPayoutStatus || 'not_required';
    const payoutError = payment.institutionPayoutError
      ? `<span class="small msg err">${esc(payment.institutionPayoutError)}</span>`
      : '';
    const retry = payment.canRetryInstitutionPayout
      ? `<button type="button" class="quiet" data-retry-payout="${esc(payment.reference)}">Retry payout</button>`
      : '';
    return `<tr><td>${esc(payment.applicantName)}</td><td>${esc(payment.applicantEmail)}</td><td>${esc(payment.gender)}</td><td>${esc(payment.currency)} ${esc(payment.amount)}</td><td>${esc(payment.reference)}</td><td><span class="pill ${payment.status === 'success' ? '' : 'off'}">${esc(payment.status)}</span></td><td><span class="pill ${['success', 'not_required'].includes(payoutStatus) ? '' : 'off'}">${esc(payoutStatus)}</span>${payoutError}${retry}</td><td class="small muted">${esc(paid)}</td><td>${esc(payment.memberActivationStatus)}</td></tr>`;
  }).join('') || '<tr><td colspan="9" class="muted">No registration payments found.</td></tr>';
  document.getElementById('paymentsPage').textContent =
    `Page ${result.page} of ${Math.max(1, result.pages)} · ${result.total} payments`;
  document.getElementById('paymentsPrevious').disabled = result.page <= 1;
  document.getElementById('paymentsNext').disabled = result.page >= result.pages;
}

document.getElementById('registrationPaymentRows').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-retry-payout]');
  if (!button) return;
  button.disabled = true;
  try {
    const result = await api(
      `/api/admin/registration-payments/${encodeURIComponent(button.dataset.retryPayout)}/retry-payout`,
      { method: 'POST' }
    );
    document.getElementById('paymentListMsg').textContent = `Institution payout status: ${result.payoutStatus}.`;
    await loadRegistrationPayments();
  } catch (error) {
    document.getElementById('paymentListMsg').textContent = error.message || 'Unable to retry the institution payout.';
    button.disabled = false;
  }
});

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
loadSchools().catch((err) => schoolSay(err.message, false));
(async () => {
  try {
    const { user } = await api('/api/auth/me');
    if (user?.role !== 'admin' || (user.adminRole || 'super') !== 'super') return;
    subAdminPanel.hidden = false;
    await loadActiveSubAdminSchools();
    await loadSubAdmins();
  } catch (error) {
    if (!subAdminPanel.hidden) subAdminSay(error.message, false);
  }
})();
