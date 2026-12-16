const db = require('../lib/db/connect');
const { HttpError } = require('../lib/http');
const { Member, RegistrationApplication, RegistrationPayment } = require('../models');
const { formatPesewas } = require('./registration-fee.service');

const PAYMENT_STATUSES = new Set(['pending', 'success', 'failed', 'abandoned', 'reversed']);

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) return fallback;
  return parsed;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listRegistrationPayments(query = {}) {
  await db.connectDB();
  const page = positiveInteger(query.page, 1, 1000000);
  const limit = positiveInteger(query.limit, 20, 100);
  const filter = {};
  const status = String(query.status || '').trim().toLowerCase();
  if (status) {
    if (!PAYMENT_STATUSES.has(status)) throw new HttpError(400, 'Payment status filter is invalid.');
    filter.status = status === 'success' ? { $in: ['success', 'successful'] } : status;
  }

  const search = String(query.q || '').trim().slice(0, 100);
  if (search) {
    const matcher = new RegExp(escapeRegex(search), 'i');
    const applicationFilters = [
      { 'registrationData.fullName': matcher },
      { emailNormalized: matcher },
    ];
    const memberIds = (await Member.find({
      $or: [{ fullName: matcher }, { email: matcher }],
    }).select('_id').lean()).map((member) => member._id);
    if (memberIds.length) applicationFilters.push({ member: { $in: memberIds } });

    const applicationIds = (await RegistrationApplication.find({ $or: applicationFilters })
      .select('_id').lean()).map((application) => application._id);
    filter.$or = [
      { reference: matcher },
      { applicantEmail: matcher },
      { application: { $in: applicationIds } },
    ];
  }

  const [total, records] = await Promise.all([
    RegistrationPayment.countDocuments(filter),
    RegistrationPayment.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate({
        path: 'application',
        select: 'status registrationData.fullName member',
        populate: { path: 'member', select: 'fullName status' },
      })
      .lean(),
  ]);

  return {
    payments: records.map((payment) => {
      const application = payment.application;
      const member = application?.member;
      const applicant = application?.registrationData;
      return {
        applicantName: applicant?.fullName || member?.fullName || 'Unavailable',
        applicantEmail: payment.applicantEmail,
        gender: payment.gender,
        amount: formatPesewas(payment.amount),
        currency: payment.currency,
        reference: payment.reference,
        status: payment.status === 'successful' ? 'success' : payment.status,
        paymentDate: payment.paidAt || payment.verifiedAt || payment.createdAt,
        institutionPayoutStatus: payment.payoutStatus || 'not_required',
        institutionPayoutError: payment.payoutError || null,
        canRetryInstitutionPayout: Boolean(
          paymentIsSuccessful(payment) && payment.payoutRecipientCode && payment.payoutStatus === 'failed'
        ),
        memberActivationStatus: member
          ? member.status
          : application?.status === 'completed' ? 'completed' : 'pending',
      };
    }),
    page,
    limit,
    total,
    pages: Math.ceil(total / limit),
  };
}

function paymentIsSuccessful(payment) {
  return payment.status === 'success' || payment.status === 'successful';
}

module.exports = { listRegistrationPayments };
