'use strict';

const ROLES = ['customer', 'helper', 'admin'];
const USER_STATUSES = ['pending_otp', 'active', 'suspended', 'deleted'];

const BADGES = ['identity', 'reference', 'police_clearance', 'healthcare_qualification'];
const BADGE_LABELS = {
  identity: 'Identity Verified',
  reference: 'Reference Checked',
  police_clearance: 'Police Clearance Reviewed',
  healthcare_qualification: 'Healthcare Qualification Verified',
};

const ID = ['identity'];
const ID_REF = ['identity', 'reference'];
const CATEGORIES = {
  child_care: { label: 'Child care', icon: 'child_care', requiredBadges: [...ID_REF, 'police_clearance'] },
  school_pickup: { label: 'School pickup', icon: 'school', requiredBadges: [...ID_REF, 'police_clearance'] },
  hospital_accompaniment: { label: 'Hospital accompaniment', icon: 'local_hospital', requiredBadges: [...ID_REF, 'healthcare_qualification'] },
  elder_care_medical: { label: 'Elder care (medical help)', icon: 'medical_services', requiredBadges: [...ID_REF, 'healthcare_qualification'] },
  transport: { label: 'Transport', icon: 'directions_car', requiredBadges: ID_REF },
  elder_checkin: { label: 'Elder check-in visit', icon: 'elderly', requiredBadges: ID },
  errands: { label: 'Errands', icon: 'directions_run', requiredBadges: ID },
  grocery_delivery: { label: 'Grocery / meal delivery', icon: 'shopping_basket', requiredBadges: ID },
  medicine_collection: { label: 'Medicine collection', icon: 'medication', requiredBadges: ID },
  document_delivery: { label: 'Document delivery', icon: 'description', requiredBadges: ID },
};
const CATEGORY_KEYS = Object.keys(CATEGORIES);
const BADGE_REQUIREMENTS = Object.fromEntries(CATEGORY_KEYS.map((k) => [k, CATEGORIES[k].requiredBadges]));

const TASK_STATUSES = ['open', 'booked', 'in_progress', 'completed', 'cancelled', 'expired'];
const SCHEDULE_TYPES = ['one_time', 'recurring'];
const FREQUENCIES = ['daily', 'weekly', 'monthly'];
const PROPOSAL_STATUSES = ['sent', 'shortlisted', 'accepted', 'declined', 'withdrawn'];
const ACTIVE_PROPOSAL = ['sent', 'shortlisted'];
const BOOKING_STATUSES = ['accepted', 'on_the_way', 'checked_in', 'in_progress', 'completed', 'confirmed', 'cancelled', 'disputed'];
// Single source of truth for legal booking transitions (FR-EXE-02, rule 10).
const BOOKING_TRANSITIONS = {
  accepted: ['on_the_way', 'checked_in', 'cancelled'],
  on_the_way: ['checked_in', 'cancelled'],
  checked_in: ['in_progress'],
  in_progress: ['completed'],
  completed: ['confirmed', 'disputed'],
  disputed: ['confirmed', 'cancelled'],
  confirmed: [],
  cancelled: [],
};
const HELPER_STATUS_STEPS = ['on_the_way', 'checked_in', 'in_progress', 'completed'];
const PAYMENT_METHODS = ['cash', 'mobile_wallet'];
const WALLET_PROVIDERS = ['esewa', 'khalti'];
const PAYMENT_STATUSES = ['pending', 'paid', 'void'];
const DIRECTIONS = ['customer_to_helper', 'helper_to_customer'];
const COMPLAINT_STATUSES = ['open', 'in_review', 'resolved', 'dismissed'];
const COMPLAINT_SOURCES = ['user_report', 'late_cancellation', 'problem_after_completion'];
const OTP_PURPOSES = ['register', 'login', 'reset'];
const VERIFICATION_STATUSES = ['pending', 'approved', 'rejected'];
const VERIFICATION_LABELS = ['citizenship_front', 'citizenship_back', 'selfie', 'document'];
const NOTIFICATION_TYPES = [
  'task_matched', 'proposal_received', 'proposal_accepted', 'proposal_declined', 'task_updated', 'task_expired',
  'booking_status', 'completion_requested', 'payment_received', 'verification_approved', 'verification_rejected',
  'complaint_update', 'message',
];

const AREAS = [
  'Kathmandu', 'Lalitpur', 'Bhaktapur', 'Kirtipur', 'Thimi', 'Budhanilkantha', 'Tokha', 'Kageshwori',
  'Godawari', 'Chandragiri', 'Gokarneshwar', 'Nagarjun', 'Tarkeshwar', 'Shankharapur', 'Changunarayan',
  'Dakshinkali', 'Mahalaxmi', 'Suryabinayak',
];

const LIMITS = {
  MIN_PRICE: 50,
  MAX_PRICE: 1000000,
  PROPOSAL_MESSAGE_MAX: 500,
  TASK_DESCRIPTION_MAX: 1000,
  CHAT_MAX: 1000,
  REVIEW_COMMENT_MAX: 500,
  AUTO_CONFIRM_HOURS: 48,
  OTP_MAX_ATTEMPTS: 5,
  OTP_COOLDOWN_SECONDS: 60,
  LOGIN_FAIL_THRESHOLD: 5,
  LOCK_MINUTES: 15,
  MAX_OCCURRENCES: 52,
  MAX_SESSIONS: 10,
  MIN_HELPER_AGE: 18,
  COMMISSION_MIN: 0.1,
  COMMISSION_MAX: 0.15,
  PROPOSAL_LIMIT_MIN: 1,
  PROPOSAL_LIMIT_MAX: 50,
  EXPIRY_DAYS_MIN: 1,
  EXPIRY_DAYS_MAX: 30,
  MAX_PROOF_PHOTOS: 5,
  MAX_VERIFICATION_FILES: 4,
  MAX_INVITES: 20,
  MATCH_NOTIFY_CAP: 200,
};

const DISCLAIMER = 'Verified means documents were reviewed, not a safety guarantee.';

module.exports = {
  ROLES, USER_STATUSES, BADGES, BADGE_LABELS, CATEGORIES, CATEGORY_KEYS, BADGE_REQUIREMENTS, TASK_STATUSES,
  SCHEDULE_TYPES, FREQUENCIES, PROPOSAL_STATUSES, ACTIVE_PROPOSAL, BOOKING_STATUSES, BOOKING_TRANSITIONS,
  HELPER_STATUS_STEPS, PAYMENT_METHODS, WALLET_PROVIDERS, PAYMENT_STATUSES, DIRECTIONS, COMPLAINT_STATUSES,
  COMPLAINT_SOURCES, OTP_PURPOSES, VERIFICATION_STATUSES, VERIFICATION_LABELS, NOTIFICATION_TYPES, AREAS, LIMITS,
  DISCLAIMER,
};
