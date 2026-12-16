const Member = require('./Member');
const User = require('./User');
const Category = require('./Category');
const Criterion = require('./Criterion');
const Venue = require('./Venue');
const Activity = require('./Activity');
const AttendanceSession = require('./AttendanceSession');
const AttendanceRecord = require('./AttendanceRecord');
const PointTransaction = require('./PointTransaction');
const PublicationSetting = require('./PublicationSetting');
const AuditLog = require('./AuditLog');
const ImportHistory = require('./ImportHistory');
const SystemSetting = require('./SystemSetting');
const LoginThrottle = require('./LoginThrottle');
const RegistrationFeeSettings = require('./RegistrationFeeSettings');
const FeeSettings = require('./FeeSettings');
const RegistrationApplication = require('./RegistrationApplication');
const RegistrationPayment = require('./RegistrationPayment');
const WelcomePageSettings = require('./WelcomePageSettings');
const ExecutiveProfile = require('./ExecutiveProfile');
const EventGallery = require('./EventGallery');
const MemberDocument = require('./MemberDocument');
const IndexImage = require('./IndexImage');
const School = require('./School');
const Institution = require('./Institution');

const all = [Member, User, Category, Criterion, Venue, Activity, AttendanceSession, AttendanceRecord,
  PointTransaction, PublicationSetting, AuditLog, ImportHistory, SystemSetting, LoginThrottle,
  RegistrationFeeSettings, FeeSettings, RegistrationApplication, RegistrationPayment,
  WelcomePageSettings, ExecutiveProfile, EventGallery, MemberDocument, IndexImage, School, Institution];

module.exports = {
  Member, User, Category, Criterion, Venue, Activity, AttendanceSession, AttendanceRecord,
  PointTransaction, PublicationSetting, AuditLog, ImportHistory, SystemSetting, LoginThrottle,
  RegistrationFeeSettings, FeeSettings, RegistrationApplication, RegistrationPayment,
  WelcomePageSettings, ExecutiveProfile, EventGallery, MemberDocument, IndexImage, School, Institution, all,
};
