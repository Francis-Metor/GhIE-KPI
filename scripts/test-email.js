const { sendTestEmail } = require('../lib/email');

async function main() {
  const recipient = process.argv[2];
  if (!recipient) {
    throw new Error('Usage: npm run test:email -- <recipient-email>');
  }

  await sendTestEmail(recipient);
  console.log(`Brevo accepted the test email for delivery to ${recipient}.`);
}

main().catch((error) => {
  console.error('Test email failed:', error.message);
  process.exitCode = 1;
});
