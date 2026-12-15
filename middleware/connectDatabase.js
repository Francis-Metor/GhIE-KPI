const db = require('../lib/db/connect');

module.exports = function connectDatabase(_req, _res, next) {
  db.connectDB().then(() => next(), next);
};
