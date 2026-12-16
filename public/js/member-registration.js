const form = document.getElementById('registrationForm');
const msg = document.getElementById('registrationMsg');
const feeNotice = document.getElementById('registrationFee');
const photoInput = form.elements.profilePhoto;
const preview = document.getElementById('photoPreview');
const previewWrap = document.getElementById('photoPreviewWrap');
const photoCheckBadge = document.getElementById('photoCheckBadge');
const photoCheckPassed = document.getElementById('photoCheckPassed');
const submit = form.querySelector('button[type="submit"]');
const genderInput = form.elements.gender;
const photoCheckStatus = document.getElementById('photoCheckStatus');
let faceModelsReady;
let profileImageUrl = '';
let fees = null;
let schoolOptionsReady = false;
let feesLoading = false;
let feeError = '';
let feeRequest = 0;
let submitting = false;
let photoSelection = 0;

async function loadFaceModels() {
  photoCheckStatus.textContent = 'Preparing photo check...';
  photoCheckStatus.setAttribute('aria-busy', 'true');
  try {
    if (!window.faceapi) throw new Error('The face-api.js browser library did not load.');
    await Promise.all([
      window.faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
      window.faceapi.nets.faceLandmark68TinyNet.loadFromUri('/models'),
    ]);
    photoCheckStatus.textContent = 'Photo check ready.';
    photoCheckStatus.className = 'muted small';
    photoCheckStatus.setAttribute('aria-busy', 'false');
  } catch (error) {
    photoCheckStatus.textContent = 'Photo check could not be prepared. Refresh the page to try again.';
    photoCheckStatus.className = 'msg err small';
    photoCheckStatus.setAttribute('aria-busy', 'false');
    console.error('Face model loading failed.', error);
    return false;
  }
  return true;
}

function loadFaceModelsOnce() {
  if (!faceModelsReady) faceModelsReady = loadFaceModels();
  return faceModelsReady;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', loadFaceModelsOnce, { once: true });
} else {
  loadFaceModelsOnce();
}

function loadPhotoImage(file) {
  return new Promise((resolve, reject) => {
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
}

async function detectHeadTiltDegrees(image) {
  const maxDimension = 960;
  const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The photo could not be prepared for checking.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const result = await window.faceapi
    .detectSingleFace(canvas, new window.faceapi.TinyFaceDetectorOptions())
    .withFaceLandmarks(true);
  if (!result) throw new Error('No face detected — please upload a clear photo of your face.');

  const leftEyePoints = result.landmarks.getLeftEye();
  const rightEyePoints = result.landmarks.getRightEye();
  if (!leftEyePoints.length || !rightEyePoints.length) {
    throw new Error('Eye landmarks could not be detected. Choose a clear, front-facing photo.');
  }
  const averagePoint = (points) => points.reduce((average, point) => ({
    x: average.x + point.x / points.length,
    y: average.y + point.y / points.length,
  }), { x: 0, y: 0 });
  const leftEye = averagePoint(leftEyePoints);
  const rightEye = averagePoint(rightEyePoints);
  return Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * (180 / Math.PI);
}

async function resizePassportPhoto(source) {
  const targetWidth = 800;
  const targetHeight = 1000;
  const sourceRatio = source.naturalWidth / source.naturalHeight;
  const targetRatio = targetWidth / targetHeight;
  let sx = 0;
  let sy = 0;
  let sw = source.naturalWidth;
  let sh = source.naturalHeight;
  if (sourceRatio > targetRatio) {
    sw = source.naturalHeight * targetRatio;
    sx = (source.naturalWidth - sw) / 2;
  } else if (sourceRatio < targetRatio) {
    sh = source.naturalWidth / targetRatio;
    sy = (source.naturalHeight - sh) / 2;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, targetWidth, targetHeight);
  context.drawImage(source, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', 0.92);
}

const say = (text, ok) => {
  msg.className = `msg ${ok ? 'ok' : 'err'}`;
  msg.textContent = text;
};

function updateFeeNotice() {
  if (!schoolOptionsReady) {
    submit.disabled = true;
    return;
  }
  if (!form.elements.school.value) {
    feeNotice.textContent = 'Select your institution to continue.';
    submit.disabled = true;
    return;
  }
  if (feesLoading) {
    feeNotice.textContent = 'Loading your institution registration fee...';
    submit.disabled = true;
    return;
  }
  if (feeError) {
    feeNotice.textContent = feeError;
    submit.disabled = true;
    return;
  }
  if (!fees) return;
  if (!fees.isEnabled) {
    feeNotice.textContent = 'Member registration payments are currently unavailable.';
    submit.disabled = true;
    return;
  }
  if (!genderInput.value) {
    feeNotice.textContent = 'Select your gender to see the registration fee.';
    submit.disabled = false;
    return;
  }
  const amount = genderInput.value === 'male' ? fees.maleFee : fees.femaleFee;
  feeNotice.textContent = `Registration fee: GHS ${amount}..`;
  submit.disabled = false;
}

async function loadSchoolFees() {
  const schoolId = form.elements.school.value;
  const request = ++feeRequest;
  fees = null;
  feeError = '';
  feesLoading = Boolean(schoolId);
  updateFeeNotice();
  if (!schoolId) return;
  try {
    const result = await api(`/api/member-registration/fees?school=${encodeURIComponent(schoolId)}`);
    if (request !== feeRequest) return;
    fees = result;
  } catch (error) {
    if (request !== feeRequest) return;
    feeError = error.message || 'Unable to load your institution registration fee.';
  } finally {
    if (request === feeRequest) {
      feesLoading = false;
      updateFeeNotice();
    }
  }
}

genderInput.addEventListener('change', updateFeeNotice);
form.elements.school.addEventListener('change', loadSchoolFees);

api('/api/member-registration/schools')
  .then(({ schools }) => {
    const schoolSelect = form.elements.school;
    if (!schools.length) {
      schoolSelect.innerHTML = '<option value="">No active schools available</option>';
      schoolSelect.disabled = true;
      document.getElementById('schoolStatus').textContent = 'Contact the chapter administrator to add an active school.';
      updateFeeNotice();
      return;
    }
    schoolSelect.innerHTML = '<option value="">Select institution</option>' +
      schools.map((school) => `<option value="${esc(school._id)}">${esc(school.name)}</option>`).join('');
    schoolOptionsReady = true;
    document.getElementById('schoolStatus').textContent = '';
    updateFeeNotice();
  })
  .catch((error) => {
    document.getElementById('schoolStatus').textContent = error.message || 'Unable to load schools.';
    updateFeeNotice();
  });

photoInput.addEventListener('change', async () => {
  const selection = ++photoSelection;
  photoCheckPassed.value = 'false';
  profileImageUrl = '';
  const file = photoInput.files[0];
  previewWrap.hidden = true;
  photoCheckBadge.hidden = true;
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    say('Choose a JPEG, PNG or WebP profile photo.', false);
    photoInput.value = '';
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    say('Photo must be smaller than 5 MB.', false);
    photoInput.value = '';
    return;
  }
  try {
    const modelsLoaded = await loadFaceModelsOnce();
    if (selection !== photoSelection) return;
    if (!modelsLoaded) throw new Error('Photo check could not be prepared. Refresh the page to try again.');
    photoCheckStatus.textContent = 'Preparing photo check...';
    photoCheckStatus.className = 'muted small';
    photoCheckStatus.setAttribute('aria-busy', 'true');
    const image = await loadPhotoImage(file);
    if (selection !== photoSelection) return;
    const headTiltDegrees = await detectHeadTiltDegrees(image);
    if (selection !== photoSelection) return;
    if (Math.abs(headTiltDegrees) > 3) throw new Error('Please upload a photo with your head straight');
    const resizedPhoto = await resizePassportPhoto(image);
    if (selection !== photoSelection) return;
    profileImageUrl = resizedPhoto;
    preview.src = profileImageUrl;
    photoCheckPassed.value = 'true';
    photoCheckBadge.hidden = false;
    previewWrap.hidden = false;
    photoCheckStatus.textContent = `Photo check passed. Head tilt: ${headTiltDegrees.toFixed(1)}°`;
    photoCheckStatus.setAttribute('aria-busy', 'false');
    say('', true);
  } catch (error) {
    if (selection !== photoSelection) return;
    photoCheckStatus.textContent = error.message || 'Photo check failed.';
    photoCheckStatus.className = 'msg err small';
    photoCheckStatus.setAttribute('aria-busy', 'false');
    say(error.message, false);
    photoInput.value = '';
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;
  if (!profileImageUrl || photoCheckPassed.value !== 'true') {
    say('Choose a photo that passes the photo check.', false);
    return;
  }
  const body = Object.fromEntries(new FormData(form));
  delete body.profilePhoto;
  body.profileImageUrl = profileImageUrl;
  submitting = true;
  submit.disabled = true;
  say('Submitting registration and preparing secure checkout...', true);
  try {
    const registration = await api('/api/members/register/pending', { method: 'POST', body });
    const result = await api('/api/payments/initialize', {
      method: 'POST',
      body: { registrationId: registration.registrationId },
    });
    say(
      `Redirecting to secure Paystack checkout. Registration fee: GHS ${result.payment.baseFee} + processing fee: GHS ${result.payment.processingFee} = GHS ${result.payment.amount}.`,
      true
    );
    location.assign(result.payment.authorizationUrl);
  } catch (error) {
    say(error.message, false);
  } finally {
    submitting = false;
    updateFeeNotice();
  }
});
