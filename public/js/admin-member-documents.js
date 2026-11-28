const ecardForm = document.getElementById('ecardForm');
const certificateForm = document.getElementById('certificateForm');
const ecardMessage = document.getElementById('ecardMsg');
const certificateMessage = document.getElementById('certificateMsg');

function showMessage(node, message, ok) {
  node.textContent = message;
  node.className = `msg ${ok ? 'ok' : 'err'}`;
}

async function uploadToCloudinary(file, kind) {
  const signature = await api('/api/admin/member-documents/upload-signature', {
    method: 'POST',
    body: { kind },
  });
  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signature.apiKey);
  form.append('timestamp', String(signature.timestamp));
  form.append('type', signature.type);
  form.append('public_id', signature.publicId);
  form.append('signature', signature.signature);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(signature.cloudName)}/raw/upload`, {
    method: 'POST',
    body: form,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error?.message || 'The file could not be uploaded to document storage.');
  if (result.public_id !== signature.publicId || result.resource_type !== 'raw' || result.type !== 'authenticated') {
    throw new Error('Document storage returned an unexpected upload result.');
  }
  return result.public_id;
}

ecardForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = document.getElementById('ecardArchive').files[0];
  if (!file || !/\.zip$/i.test(file.name)) {
    showMessage(ecardMessage, 'Choose a ZIP archive.', false);
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    showMessage(ecardMessage, 'The ZIP archive must be no larger than 25 MB.', false);
    return;
  }
  const button = document.getElementById('ecardSubmit');
  button.disabled = true;
  showMessage(ecardMessage, 'Uploading and matching e-cards...', true);
  try {
    const publicId = await uploadToCloudinary(file, 'ecards');
    const result = await api('/api/admin/member-documents/ecards/import', {
      method: 'POST',
      body: { publicId },
    });
    const details = result.errors.length ? ` ${result.errors.join(' ')}` : '';
    showMessage(ecardMessage, `Uploaded ${result.uploaded}; skipped or failed ${result.failed}.${details}`, result.failed === 0);
    ecardForm.reset();
  } catch (error) {
    showMessage(ecardMessage, error.message, false);
  } finally {
    button.disabled = false;
  }
});

certificateForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const file = document.getElementById('certificateTemplate').files[0];
  if (!file) {
    showMessage(certificateMessage, 'Choose a certificate template file.', false);
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    showMessage(certificateMessage, 'The certificate template must be no larger than 15 MB.', false);
    return;
  }
  const button = document.getElementById('certificateSubmit');
  button.disabled = true;
  showMessage(certificateMessage, 'Uploading certificate template...', true);
  try {
    const publicId = await uploadToCloudinary(file, 'certificate');
    const result = await api('/api/admin/member-documents/certificate-template', {
      method: 'PUT',
      body: {
        publicId,
        nameYPercent: Number(certificateForm.elements.nameYPercent.value),
        memberIdYPercent: Number(certificateForm.elements.memberIdYPercent.value),
        fontSize: Number(certificateForm.elements.fontSize.value),
      },
    });
    document.getElementById('templateStatus').textContent = `Current template: ${result.originalName}`;
    showMessage(certificateMessage, 'Certificate template saved. Members can now download their generated certificates.', true);
    certificateForm.reset();
  } catch (error) {
    showMessage(certificateMessage, error.message, false);
  } finally {
    button.disabled = false;
  }
});

(async () => {
  try {
    const settings = await api('/api/admin/member-documents/certificate-template');
    document.getElementById('templateStatus').textContent = settings.configured
      ? `Current template: ${settings.originalName}`
      : 'No certificate template has been configured.';
    certificateForm.elements.nameYPercent.value = settings.nameYPercent;
    certificateForm.elements.memberIdYPercent.value = settings.memberIdYPercent;
    certificateForm.elements.fontSize.value = settings.fontSize;
  } catch (error) {
    if (error.status === 401 || error.status === 403) location.href = '/admin/login.html';
    else showMessage(certificateMessage, error.message, false);
  }
})();
