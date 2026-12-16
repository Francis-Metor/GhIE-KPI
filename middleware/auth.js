const db = require('../lib/db/connect');
const User = require('../models/User');
const mongoose = require('mongoose');
const { readSessionCookie, verifySession } = require('../lib/auth/session');

// Sets req.user from the session cookie, or null. The account is re-checked in the database each time,
// so a disabled admin or deactivated member loses access straight away.
async function attachUser(req, res, next) {
  try {
    req.user = null;
    const payload = verifySession(readSessionCookie(req));
    if (payload) {
      await db.connectDB();
      const user = await User.findById(payload.sub)
        .populate('member', 'status memberType')
        .populate('assignedSchool', 'name');
      const memberOk = user?.role !== 'member' || user.member?.status === 'active';
      const schoolId = user?.assignedSchool
        ? String(user.assignedSchool._id || user.assignedSchool)
        : null;
      const claimsMatch = user?.role !== 'admin' || (
        (payload.adminRole || 'super') === (user.adminRole || 'super') &&
        (payload.assignedSchool || null) === schoolId
      );
      if (user && user.status === 'active' && user.role === payload.role && memberOk && claimsMatch) req.user = user;
    }
    next();
  } catch (err) { next(err); }
}

const requireAuth = (req, res, next) =>
  req.user ? next() : res.status(401).json({ error: 'Please sign in.' });

// Role checks happen here on the server for every protected route. Hidden buttons are not security.
const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'You do not have access to this.' });
  next();
};

const requireSuperAdmin = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.role !== 'admin' || (req.user.adminRole || 'super') !== 'super') {
    return res.status(403).json({ error: 'You do not have access to this.' });
  }
  next();
};

function requireSubAdminScope(req, res, next) {
  req.scopedSchool = undefined;
  const adminRole = req.user?.adminRole || 'super';

  if (adminRole === 'sub') {
    const assignedSchool = req.user.assignedSchool?._id || req.user.assignedSchool;
    if (!mongoose.isObjectIdOrHexString(assignedSchool)) {
      return res.status(403).json({ error: 'This sub-admin is not assigned to a valid school.' });
    }
    req.scopedSchool = String(assignedSchool);
  } else if (adminRole === 'super') {
    if (req.query.school !== undefined && req.query.school !== '') {
      if (!mongoose.isObjectIdOrHexString(req.query.school)) {
        return res.status(400).json({ error: 'Invalid school filter.' });
      }
      req.scopedSchool = String(req.query.school);
    }
  } else {
    return res.status(403).json({ error: 'You do not have access to this.' });
  }

  next();
}

module.exports = { attachUser, requireAuth, requireRole, requireSuperAdmin, requireSubAdminScope };
