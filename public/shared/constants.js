// Shared constants for the Worker, the page and the tests.
// Shared modules must not touch window, document, localStorage or Worker bindings.

export const USERS = ['Husband', 'Wife'];
export const CATEGORIES = ['Groceries', 'Dining Out', 'Transport & Fuel', 'Bills & Utilities', 'Shopping',
  'Health & Medical', 'Entertainment', 'Home & Rent', 'Other'];
export const DEFAULT_CATEGORY = 'Other';
// Rent and bills: counted once in a pace projection and left out by "Everyday only".
export const FIXED_CATEGORIES = ['Home & Rent', 'Bills & Utilities'];
export const LIMITS = {
  TEXT_MAX: 500,
  DESCRIPTION_MAX: 200,
  AMOUNT_MAX_PAISE: 1_000_000_000,   // hard ceiling: 1 crore rupees
  CONFIRM_ABOVE_PAISE: 10_000_000,   // above 1 lakh rupees needs confirm_large
  MIN_DATE: '2020-01-01',
  FUTURE_DAYS: 1,                    // expense_date may be at most IST today + 1
  TODAY_SKEW_DAYS: 1,                // a client "today" is trusted within 1 day of IST today
  MAX_RANGE_DAYS: 400,
  BODY_MAX_BYTES: 8192,
  OUTBOX_MAX: 50,
};
export const USER_META = {
  // ink is the text colour on the person's colour; avatar is the King of Spades or Queen of Hearts in shades
  Husband: { initial: 'H', emoji: '👨', color: '#257de0', ink: '#ffffff', avatar: '/icons/avatar-husband.png' },
  Wife:    { initial: 'W', emoji: '👩', color: '#f47230', ink: '#0f172a', avatar: '/icons/avatar-wife.png' },
};
export const CATEGORY_META = {
  'Groceries':         { emoji: '🛒', short: 'Groceries' },
  'Dining Out':        { emoji: '🍽️', short: 'Dining' },
  'Transport & Fuel':  { emoji: '⛽', short: 'Transport' },
  'Bills & Utilities': { emoji: '💡', short: 'Bills' },
  'Shopping':          { emoji: '🛍️', short: 'Shopping' },
  'Health & Medical':  { emoji: '💊', short: 'Health' },
  'Entertainment':     { emoji: '🎬', short: 'Fun' },
  'Home & Rent':       { emoji: '🏠', short: 'Home' },
  'Other':             { emoji: '📦', short: 'Other' },
};
