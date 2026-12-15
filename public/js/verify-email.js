const message = document.getElementById('verificationMessage');
const verifyButton = document.getElementById('verifyEmailButton');
const resendButton = document.getElementById('resendVerificationButton');
const links = document.getElementById('verificationLinks');
const params = new URLSearchParams(location.search);
const email = params.get('email') || '';
const token = params.get('token') || '';

function showMessage(text, type) {
  message.className = `msg${type ? ` ${type}` : ''}`;
  message.textContent = text;
}

if (!email || !token) {
  showMessage('This verification link is incomplete or invalid.', 'err');
  verifyButton.hidden = true;
  resendButton.hidden = !email;
}

verifyButton.addEventListener('click', async () => {
  verifyButton.disabled = true;
  showMessage('Verifying your email address...', '');
  try {
    const query = new URLSearchParams({ email, token });
    const result = await api(`/api/verify-email?${query.toString()}`);
    showMessage(result.message || 'Your email has been verified.', 'ok');
    verifyButton.hidden = true;
    resendButton.hidden = true;
    links.hidden = false;
  } catch (error) {
    showMessage(error.message || 'This verification link could not be used.', 'err');
    verifyButton.disabled = false;
    resendButton.hidden = !email;
  }
});

resendButton.addEventListener('click', async () => {
  resendButton.disabled = true;
  showMessage('Requesting a new verification email...', '');
  try {
    const result = await api('/api/resend-verification', { method: 'POST', body: { email } });
    showMessage(result.message, 'ok');
  } catch (error) {
    showMessage(error.message || 'A new verification email could not be requested.', 'err');
  } finally {
    resendButton.disabled = false;
  }
});
