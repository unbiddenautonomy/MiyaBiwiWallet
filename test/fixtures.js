// Shared fixture for the summary and CSV tests (not a test file itself).
export const rows = [
  { id: 7, expense_date: '2026-12-03', user_name: 'Wife', description: 'Zepto, "big" order', category: 'Groceries',
    is_auto_categorized: true, amount_paise: 125050, raw_text: 'zepto 1250.50\nsecond line', created_at: '2026-12-03T05:10:00.000Z' },
  { id: 3, expense_date: '2026-12-01', user_name: 'Husband', description: '=HYPERLINK("http://x","rent")', category: 'Home & Rent',
    is_auto_categorized: false, amount_paise: 2500000, raw_text: null, created_at: '2026-12-06T18:45:12Z' },
  { id: 4, expense_date: '2026-12-01', user_name: 'Wife', description: '-5 discount chai', category: 'Dining Out',
    is_auto_categorized: true, amount_paise: 2000, raw_text: '+91 chai 20', created_at: '2026-12-01T03:00:00Z' },
];
