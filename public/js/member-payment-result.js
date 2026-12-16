const title = document.getElementById('paymentTitle');
const message = document.getElementById('paymentMessage');
const retry = document.getElementById('retryCheck');
const retryPayment = document.getElementById('retryPayment');
const links = document.getElementById('paymentLinks');
const paymentDetails = document.getElementById('paymentDetails');
const query = new URLSearchParams(location.search);
const reference = query.get('reference') || query.get('trxref');

async function verifyPayment() {
  retry.disabled = true;
  retryPayment.hidden = true;
  title.textContent = 'Checking payment';
  message.className = 'msg';
  message.textContent = 'Verifying the transaction securely...';
  paymentDetails.textContent = '';
  links.hidden = true;
  try {
    const result = await api(`/api/payments/verify/${encodeURIComponent(reference)}`);
    paymentDetails.textContent =
      `Registration fee: GHS ${result.baseFee} + processing fee: GHS ${result.processingFee} = GHS ${result.amount} · Reference: ${result.reference}`;
    if (result.status === 'success') {
      title.textContent = 'Registration complete';
      message.className = 'msg ok';
      message.textContent = `Payment confirmed. ${result.member.fullName}, your member account is active. Check your email and verify it before signing in.`;
      links.innerHTML = '<a href="/auth/login.html">Go to member sign in</a>';
      links.hidden = false;
      retry.hidden = true;
    } else if (['failed', 'abandoned', 'reversed'].includes(result.status)) {
      title.textContent = 'Payment not completed';
      message.className = 'msg err';
      message.textContent = result.status === 'reversed'
        ? 'Paystack reports that this transaction was reversed. Your registration is not confirmed.'
        : 'Paystack did not confirm payment. Your member account has not been activated.';
      links.hidden = false;
      retry.hidden = true;
      retryPayment.hidden = result.status === 'reversed';
    } else {
      title.textContent = 'Payment is processing';
      message.className = 'msg';
      message.textContent = 'Payment is not confirmed yet. Your member account will only be activated after verification.';
      retry.hidden = false;
    }
  } catch (error) {
    title.textContent = 'Unable to verify payment';
    message.className = 'msg err';
    message.textContent = error.message;
    retry.hidden = false;
  } finally {
    retry.disabled = false;
  }
}

retry.addEventListener('click', verifyPayment);

retryPayment.addEventListener('click', async () => {
  retryPayment.disabled = true;
  message.className = 'msg';
  message.textContent = 'Preparing a new secure payment attempt...';
  try {
    const result = await api('/api/member-registration/retry', {
      method: 'POST',
      body: { reference },
    });
    location.assign(result.payment.authorizationUrl);
  } catch (error) {
    message.className = 'msg err';
    message.textContent = error.message;
    retryPayment.disabled = false;
  }
});

if (reference) verifyPayment();
else {
  title.textContent = 'Payment reference missing';
  message.className = 'msg err';
  message.textContent = 'We could not identify this payment. Your member account has not been activated.';
  paymentDetails.textContent = '';
  links.hidden = false;
}
