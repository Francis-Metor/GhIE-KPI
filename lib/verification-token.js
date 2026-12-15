const crypto = require('crypto');

function hashVerificationToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

module.exports = { hashVerificationToken };
