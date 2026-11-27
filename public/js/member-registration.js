const form = document.getElementById('registrationForm');
const msg = document.getElementById('registrationMsg');
const feeNotice = document.getElementById('registrationFee');
const photoInput = form.elements.profilePhoto;
const preview = document.getElementById('photoPreview');
const submit = form.querySelector('button[type="submit"]');
const genderInput = form.elements.gender;
let profileImageUrl = '';
let fees = null;
let submitting = false;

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
  feeNotice.textContent = `Registration fee: GHS ${amount}. Other and undisclosed gender selections use the female fee.`;
  submit.disabled = false;
}

genderInput.addEventListener('change', updateFeeNotice);

api('/api/member-registration/fees')
  .then((result) => {
    fees = result;
    updateFeeNotice();
  })
  .catch((error) => {
    feeNotice.textContent = error.message || 'Unable to load current registration fees.';
    submit.disabled = true;
  });

photoInput.addEventListener('change', async () => {
  profileImageUrl = '';
  const file = photoInput.files[0];
  preview.hidden = true;
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    say('Choose a JPEG, PNG or WebP profile photo.', false);
    photoInput.value = '';
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    say('Profile photo must be smaller than 2 MB.', false);
    photoInput.value = '';
    return;
  }
  try {
    profileImageUrl = await resizePassportPhoto(file);
    preview.src = profileImageUrl;
    preview.hidden = false;
    say('', true);
  } catch (error) {
    say(error.message, false);
    photoInput.value = '';
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;
  if (!profileImageUrl) {
    say('Choose a valid profile photo.', false);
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
    say(`Redirecting to secure Paystack checkout for GHS ${result.payment.amount}.`, true);
    location.assign(result.payment.authorizationUrl);
  } catch (error) {
    say(error.message, false);
  } finally {
    submitting = false;
    updateFeeNotice();
  }
});
