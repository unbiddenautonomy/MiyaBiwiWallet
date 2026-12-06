// Natural-language expense parsing and keyword-based auto-categorization.
// Pure functions with no Worker-specific APIs, so they run in Workers and in Node tests alike.

import { INDIAN_KEYWORDS } from './keywords-india.js';

export const CATEGORIES = [
  'Groceries',
  'Dining Out',
  'Transport & Fuel',
  'Bills & Utilities',
  'Shopping',
  'Health & Medical',
  'Entertainment',
  'Home & Rent',
  'Other',
];

export const DEFAULT_CATEGORY = 'Other';

// Tie-break order when two categories score the same: more specific spending types first.
const TIE_BREAK_ORDER = [
  'Groceries',
  'Dining Out',
  'Transport & Fuel',
  'Bills & Utilities',
  'Health & Medical',
  'Home & Rent',
  'Entertainment',
  'Shopping',
  'Other',
];

// Keyword weights: merchants/brands are strong signals, general nouns normal, ambiguous words weak.
// A keyword's score is weight x number of words, so "swiggy instamart" (strong, 2 words)
// beats "swiggy" (strong, 1 word) and "amazon prime" beats "amazon".
const WEIGHT = { strong: 3, normal: 2, weak: 1 };

const CATEGORY_KEYWORDS = {
  Groceries: {
    strong: [
      'blinkit', 'zepto', 'instamart', 'swiggy instamart', 'bigbasket', 'big basket', 'bb daily', 'bbdaily',
      'dmart', 'd mart', 'd-mart', 'jiomart', 'jio mart', 'reliance fresh', 'reliance smart', 'smart bazaar',
      'more supermarket', 'more megastore', "spencer's", 'spencers', "nature's basket", 'natures basket',
      'star bazaar', 'ratnadeep', 'freshtohome', 'fresh to home', 'licious', 'country delight', 'milkbasket',
      'amazon fresh', 'flipkart minutes', 'flipkart supermart', 'flipkart grocery', 'grofers', 'dunzo daily',
      'lulu hypermarket', 'easyday', 'vishal mega mart', 'costco', 'walmart', 'whole foods', "trader joe's",
      'trader joes', 'aldi', 'lidl', 'tesco', "sainsbury's", 'sainsburys', 'kroger', 'safeway', 'asda',
      'carrefour', 'nilgiris', 'heritage milk', 'amul milk', 'nandini milk', 'mother dairy',
    ],
    normal: [
      'grocery', 'groceries', 'vegetable', 'vegetables', 'veggies', 'veg', 'sabzi', 'sabji', 'subzi', 'fruit',
      'fruits', 'milk', 'curd', 'dahi', 'paneer', 'egg', 'eggs', 'bread', 'rice', 'atta', 'maida', 'dal', 'daal',
      'oil', 'cooking oil', 'sugar', 'salt', 'onion', 'onions', 'tomato', 'tomatoes', 'potato', 'potatoes',
      'kirana', 'supermarket', 'hypermarket', 'provisions', 'ration', 'meat', 'chicken', 'mutton', 'fish',
      'prawns', 'butter', 'cheese', 'flour', 'cereal', 'cornflakes', 'oats', 'masala', 'spices', 'ghee',
      'coconut', 'banana', 'bananas', 'apple', 'apples', 'mango', 'mangoes', 'pulses', 'grains', 'jaggery',
      'tea powder', 'coffee powder', 'detergent', 'toiletries', 'soap', 'shampoo', 'toothpaste', 'household items',
    ],
    weak: ['market', 'store', 'mart'],
  },
  'Dining Out': {
    strong: [
      'swiggy', 'zomato', 'eatsure', 'dominos', "domino's", 'pizza hut', "mcdonald's", 'mcdonalds', 'mcd',
      'kfc', 'burger king', 'subway', 'starbucks', 'ccd', 'cafe coffee day', 'chai point', 'chaayos',
      'third wave', 'blue tokai', 'haldiram', 'haldirams', "haldiram's", 'barbeque nation', 'bbq nation',
      'behrouz', 'faasos', 'box8', 'freshmenu', 'wow momo', 'theobroma', 'taco bell', 'baskin robbins',
      'naturals ice cream', 'paradise biryani', 'meghana', 'a2b', 'adyar ananda bhavan', 'saravana bhavan',
      'mtr', 'bikanervala', 'social', 'uber eats', 'doordash', 'deliveroo', 'grubhub', 'just eat', 'chipotle',
      "wendy's", 'tim hortons', 'dunkin', 'costa coffee', 'krispy kreme',
    ],
    normal: [
      'restaurant', 'restro', 'cafe', 'café', 'dinner', 'lunch', 'breakfast', 'brunch', 'takeaway', 'takeout',
      'dine', 'dining', 'dine out', 'eating out', 'ate out', 'food delivery', 'food order', 'biryani', 'pizza',
      'burger', 'dosa', 'idli', 'vada', 'chai', 'tea', 'coffee', 'juice', 'snacks', 'snack', 'ice cream',
      'icecream', 'dessert', 'desserts', 'bakery', 'cake', 'pastry', 'beer', 'bar', 'pub', 'drinks', 'cocktails',
      'momos', 'momo', 'sandwich', 'thali', 'street food', 'chaat', 'pani puri', 'golgappa', 'samosa', 'shawarma',
      'rolls', 'noodles', 'manchurian', 'kebab', 'tandoori', 'canteen', 'mess', 'tiffin', 'meal', 'meals',
      'food', 'treat',
    ],
    weak: ['order', 'party food'],
  },
  'Transport & Fuel': {
    strong: [
      'uber', 'ola', 'rapido', 'blusmart', 'namma yatri', 'yatri', 'irctc', 'redbus', 'abhibus', 'indigo',
      'air india', 'vistara', 'spicejet', 'akasa', 'akasa air', 'air india express', 'indian oil', 'iocl',
      'bharat petroleum', 'bpcl', 'hp petrol', 'hpcl', 'shell', 'nayara', 'jio-bp', 'jio bp', 'fastag',
      'lyft', 'bolt', 'grab', 'quick ride', 'yulu', 'bounce', 'zoomcar', 'revv', 'metro card', 'namma metro',
      'delhi metro', 'mumbai metro', 'bmtc', 'best bus', 'ksrtc', 'msrtc', 'tsrtc', 'apsrtc',
    ],
    normal: [
      'petrol', 'diesel', 'fuel', 'cng', 'petrol pump', 'gas station', 'auto', 'autorickshaw', 'auto rickshaw',
      'rickshaw', 'cab', 'taxi', 'metro', 'bus', 'train', 'railway', 'rail', 'flight', 'flights', 'airfare',
      'airport', 'toll', 'parking', 'car wash', 'car service', 'bike service', 'tyre', 'tyres', 'tire',
      'puncture', 'ev charging', 'charging station', 'commute', 'travel', 'ride', 'ferry', 'tempo', 'bike taxi',
      'car repair', 'bike repair', 'engine oil', 'insurance renewal car',
    ],
    weak: ['trip fare', 'fare'],
  },
  'Bills & Utilities': {
    strong: [
      'bescom', 'msedcl', 'mahadiscom', 'tata power', 'adani electricity', 'bses', 'tneb', 'tangedco', 'kseb',
      'cesc', 'torrent power', 'indane', 'hp gas', 'bharat gas', 'mgl', 'igl', 'jio fiber', 'jiofiber',
      'airtel', 'airtel xstream', 'jio', 'vi', 'vodafone', 'idea', 'bsnl', 'act fibernet', 'hathway',
      'excitel', 'tata play', 'tata sky', 'dish tv', 'sun direct', 'd2h', 'lic', 'bwssb', 'comcast', 'verizon',
      'at&t', 't-mobile',
    ],
    normal: [
      'electricity', 'electricity bill', 'power bill', 'current bill', 'light bill', 'water bill', 'water tax',
      'gas bill', 'gas cylinder', 'cylinder', 'lpg', 'piped gas', 'internet', 'wifi', 'wi-fi', 'broadband',
      'recharge', 'mobile recharge', 'phone recharge', 'mobile bill', 'phone bill', 'postpaid', 'prepaid',
      'dth', 'cable tv', 'insurance', 'premium', 'insurance premium', 'emi', 'loan emi', 'credit card bill',
      'tax', 'income tax', 'property tax', 'utility', 'utilities', 'sip', 'mutual fund', 'bank charges',
      'fees', 'school fees', 'tuition fees', 'tuition',
    ],
    weak: ['bill', 'bills', 'payment', 'subscription'],
  },
  Shopping: {
    strong: [
      'amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'nykaa', 'tata cliq', 'croma', 'reliance digital',
      'vijay sales', 'ikea', 'decathlon', 'lifestyle', 'westside', 'pantaloons', 'max fashion', 'zara', 'h&m',
      'uniqlo', 'lenskart', 'firstcry', 'snapdeal', 'shoppers stop', 'central', 'trends', 'zudio', 'bata',
      'puma', 'nike', 'adidas', 'apple store', 'samsung store', 'tanishq', 'caratlane', 'fabindia', 'biba',
      'manyavar', 'purplle', 'mamaearth', 'sugar cosmetics', 'ebay', 'target', 'best buy', 'etsy', 'shein',
      'aliexpress', 'temu',
    ],
    normal: [
      'clothes', 'clothing', 'shirt', 'shirts', 't-shirt', 'tshirt', 'jeans', 'trousers', 'dress', 'dresses',
      'saree', 'sari', 'kurta', 'kurti', 'lehenga', 'shoes', 'footwear', 'sandals', 'slippers', 'chappal',
      'heels', 'bag', 'handbag', 'backpack', 'wallet', 'watch', 'jewellery', 'jewelry', 'gold', 'earrings',
      'gadget', 'gadgets', 'phone', 'mobile', 'smartphone', 'laptop', 'tablet', 'headphones', 'earphones',
      'earbuds', 'charger', 'electronics', 'gift', 'gifts', 'cosmetics', 'makeup', 'skincare', 'perfume',
      'shopping', 'mall', 'stationery', 'books', 'book', 'toys', 'toy', 'sunglasses', 'accessories',
    ],
    weak: ['online order', 'purchase'],
  },
  'Health & Medical': {
    strong: [
      'apollo', 'apollo pharmacy', '1mg', 'tata 1mg', 'pharmeasy', 'netmeds', 'medplus', 'practo', 'thyrocare',
      'lal path labs', 'dr lal', 'metropolis', 'healthians', 'cult.fit', 'cultfit', 'cult fit', 'fortis',
      'manipal hospital', 'max hospital', 'narayana health', 'aster', 'cloudnine', 'wellness forever',
      'cvs', 'walgreens', 'boots',
    ],
    normal: [
      'pharmacy', 'chemist', 'medical', 'medicine', 'medicines', 'meds', 'tablets', 'capsules', 'syrup',
      'doctor', 'dr', 'clinic', 'hospital', 'consultation', 'checkup', 'check-up', 'lab test', 'blood test',
      'diagnostic', 'diagnostics', 'scan', 'x-ray', 'xray', 'mri', 'ct scan', 'ultrasound', 'dentist', 'dental',
      'physio', 'physiotherapy', 'gym', 'gym membership', 'yoga', 'vitamins', 'supplements', 'protein',
      'health', 'health insurance', 'optician', 'eye test', 'spectacles', 'therapy', 'therapist',
      'vaccine', 'vaccination', 'injection', 'surgery', 'pathology', 'ointment', 'bandage', 'first aid',
    ],
    weak: ['fitness'],
  },
  Entertainment: {
    strong: [
      'netflix', 'prime video', 'amazon prime', 'hotstar', 'disney+', 'disney plus', 'jiocinema', 'jiohotstar',
      'jio hotstar', 'sonyliv', 'sony liv', 'zee5', 'spotify', 'youtube premium', 'apple music', 'apple tv',
      'gaana', 'wynk', 'bookmyshow', 'book my show', 'district app', 'paytm insider', 'pvr', 'inox',
      'cinepolis', 'playstation', 'ps5', 'xbox', 'steam', 'nintendo', 'wonderla', 'imagicaa', 'smaaash',
      'timezone', 'airbnb', 'oyo', 'makemytrip', 'goibibo', 'booking.com', 'agoda', 'cleartrip', 'hbo max',
    ],
    normal: [
      'movie', 'movies', 'cinema', 'film', 'concert', 'standup', 'stand-up', 'comedy show', 'play', 'theatre',
      'theater', 'game', 'games', 'gaming', 'bowling', 'amusement park', 'water park', 'outing', 'vacation',
      'holiday', 'trip', 'hotel', 'resort', 'homestay', 'staycation', 'party', 'club', 'clubbing', 'event',
      'museum', 'zoo', 'picnic', 'sightseeing', 'trek', 'trekking', 'ott', 'streaming', 'music', 'hobby',
      'birthday party', 'anniversary', 'date night',
    ],
    weak: ['tickets', 'ticket', 'fun'],
  },
  'Home & Rent': {
    strong: [
      'nobroker', 'nestaway', 'pepperfry', 'urban ladder', 'urban company', 'urbanclap', 'wakefit',
      'sleepwell', 'home centre', 'home center', 'nilkamal', 'godrej interio', 'housejoy', 'livspace',
      'mygate', 'nobrokerhood', 'home depot', 'wayfair',
    ],
    normal: [
      'rent', 'house rent', 'flat rent', 'room rent', 'landlord', 'maintenance', 'society maintenance',
      'society', 'apartment maintenance', 'deposit', 'security deposit', 'brokerage', 'broker', 'furniture',
      'sofa', 'bed', 'mattress', 'curtains', 'plumber', 'electrician', 'carpenter', 'repair', 'repairs',
      'cleaning', 'deep cleaning', 'maid', 'maid salary', 'cook salary', 'house help', 'househelp', 'laundry',
      'dry clean', 'dry cleaning', 'ironing', 'pest control', 'painting', 'home decor', 'decor', 'appliance',
      'appliances', 'fridge', 'refrigerator', 'washing machine', 'microwave', 'mixer', 'utensils', 'kitchen',
      'cookware', 'bedsheet', 'bedsheets', 'pillow', 'plants', 'gardening', 'housing', 'lightbulb', 'bulb',
    ],
    weak: ['home', 'house'],
  },
};

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Pre-compile one regex per keyword. Word boundaries are defined as "not a letter or digit" so
// that keywords containing punctuation ("h&m", "cult.fit", "domino's") still match cleanly,
// and an optional plural "s"/"es" is allowed.
// Merge the general list with the Indian (Hindi/Gujarati/dishes/brands) vocabulary.
const ALL_KEYWORDS = {};
for (const source of [CATEGORY_KEYWORDS, INDIAN_KEYWORDS]) {
  for (const [category, groups] of Object.entries(source)) {
    ALL_KEYWORDS[category] ??= {};
    for (const [strength, words] of Object.entries(groups)) {
      ALL_KEYWORDS[category][strength] = [...new Set([...(ALL_KEYWORDS[category][strength] || []), ...words])];
    }
  }
}

const COMPILED_KEYWORDS = [];
for (const [category, groups] of Object.entries(ALL_KEYWORDS)) {
  for (const [strength, words] of Object.entries(groups)) {
    for (const word of words) {
      const normalized = word.toLowerCase();
      const pattern = escapeRegExp(normalized).replace(/\s+/g, '\\s+');
      COMPILED_KEYWORDS.push({
        category,
        keyword: normalized,
        score: WEIGHT[strength] * normalized.split(/\s+/).length,
        regex: new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu'),
      });
    }
  }
}

function normalizeForMatching(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classify free text into one of CATEGORIES using weighted keyword matching.
 * Returns { category, matched } where matched lists the keywords that contributed to the winner.
 */
export function categorize(text) {
  const haystack = normalizeForMatching(text);
  if (!haystack) return { category: DEFAULT_CATEGORY, matched: [] };

  const scores = new Map();
  const matches = new Map();
  for (const entry of COMPILED_KEYWORDS) {
    if (entry.regex.test(haystack)) {
      scores.set(entry.category, (scores.get(entry.category) || 0) + entry.score);
      if (!matches.has(entry.category)) matches.set(entry.category, []);
      matches.get(entry.category).push(entry.keyword);
    }
  }
  if (scores.size === 0) return { category: DEFAULT_CATEGORY, matched: [] };

  let best = null;
  let bestScore = -1;
  for (const category of TIE_BREAK_ORDER) {
    const score = scores.get(category) || 0;
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return { category: best, matched: matches.get(best) || [] };
}

// ---------------------------------------------------------------------------
// Amount extraction
// ---------------------------------------------------------------------------

const SMALL_NUMBERS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const MULTIPLIERS = {
  hundred: 100, thousand: 1000, k: 1000, lakh: 100000, lakhs: 100000, lac: 100000, lacs: 100000,
  crore: 10000000, crores: 10000000, million: 1000000,
};

/**
 * Replace runs of English number words ("four hundred eighty", "two thousand five hundred",
 * "one lakh") with digits, so dictated amounts parse the same as typed ones.
 */
export function wordsToDigits(text) {
  const tokens = String(text).split(/(\s+)/);
  const out = [];
  let run = [];

  const flush = () => {
    if (run.length === 0) return;
    const words = run.filter((t) => !/^\s+$/.test(t)).map((t) => t.toLowerCase().replace(/-/g, ' '));
    const flat = words.flatMap((w) => w.split(' ')).filter((w) => w && w !== 'and');
    // A bare scale word right after digits ("1.5 lakh", "2 thousand") is left for the amount
    // regex to apply; on its own ("hundred rupees") it stands for 1 x that scale.
    const previous = out.filter((t) => !/^\s+$/.test(t)).pop() || '';
    const followsDigits = /\d$/.test(previous);
    const hasValue = flat.some((w) => w in SMALL_NUMBERS) || (!followsDigits && flat.some((w) => w in MULTIPLIERS));
    if (!hasValue) {
      out.push(...run);
    } else {
      let total = 0;
      let current = 0;
      // Tracks a lone leading digit word so colloquial prices like "one fifty" (150) or
      // "four twenty" (420) read the way they are said in India.
      let loneUnit = false;
      for (const w of flat) {
        if (w in SMALL_NUMBERS) {
          const value = SMALL_NUMBERS[w];
          if (loneUnit && value >= 10) {
            current = current * 100 + value;
            loneUnit = false;
          } else {
            loneUnit = current === 0 && value >= 1 && value <= 9;
            current += value;
          }
          continue;
        }
        loneUnit = false;
        if (w === 'hundred') {
          current = (current || 1) * 100;
        } else if (w in MULTIPLIERS) {
          total += (current || 1) * MULTIPLIERS[w];
          current = 0;
        }
      }
      out.push(String(total + current));
      // Preserve trailing whitespace that was swallowed into the run.
      const last = run[run.length - 1];
      if (/^\s+$/.test(last)) out.push(last);
    }
    run = [];
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (/^\s+$/.test(token)) {
      if (run.length) run.push(token);
      else out.push(token);
      continue;
    }
    const parts = token.toLowerCase().split('-');
    const isNumberWord = parts.every((p) => p in SMALL_NUMBERS || (p in MULTIPLIERS && p !== 'k'));
    const isAnd = token.toLowerCase() === 'and' && run.length > 0;
    if (isNumberWord || isAnd) {
      run.push(token);
    } else {
      // A trailing "and" is not part of the number ("fifty and chips").
      while (run.length && (/^\s+$/.test(run[run.length - 1]) || run[run.length - 1].toLowerCase() === 'and')) {
        const popped = run.pop();
        tokens.splice(i, 0, popped);
      }
      flush();
      out.push(tokens[i]);
    }
  }
  while (run.length && (/^\s+$/.test(run[run.length - 1]) || run[run.length - 1].toLowerCase() === 'and')) {
    const popped = run.pop();
    flush();
    out.push(popped);
  }
  flush();
  return out.join('');
}

const CURRENCY_PREFIX = String.raw`(?:₹|rs\.?|inr|rupees?|\$|usd)`;
const CURRENCY_SUFFIX = String.raw`(?:₹|rs\.?|inr|rupees?|bucks|\/-)`;
// Units that mark a number as a quantity, time or ordinal rather than the price.
const NON_AMOUNT_UNITS = new Set([
  'kg', 'kgs', 'kilo', 'kilos', 'g', 'gm', 'gms', 'gram', 'grams', 'l', 'ltr', 'ltrs', 'litre', 'litres',
  'liter', 'liters', 'ml', 'pc', 'pcs', 'piece', 'pieces', 'dozen', 'dozens', 'packet', 'packets', 'pack',
  'packs', 'x', 'unit', 'units', 'nos', 'no', 'hr', 'hrs', 'hour', 'hours', 'min', 'mins', 'minute',
  'minutes', 'km', 'kms', 'am', 'pm', 'th', 'st', 'nd', 'rd', 'percent', '%', 'people', 'persons', 'pax',
  'days', 'day', 'nights', 'night', 'months', 'month', 'years', 'year', 'plates', 'plate', 'bottles',
  'bottle', 'cups', 'cup', 'tickets', 'items', 'kms.', 'sqft', 'gb', 'mb',
]);

const NUMBER_PATTERN = String.raw`(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)`;
const SCALE_PATTERN = String.raw`(?:\s*(k|hundred|thousand|lakhs?|lacs?|crores?)(?![\p{L}\p{N}]))?`;

function toNumber(raw, scale) {
  let value = parseFloat(raw.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  if (scale) {
    const key = scale.toLowerCase();
    if (key === 'hundred') value *= 100;
    else if (key === 'k' || key === 'thousand') value *= 1000;
    else if (key.startsWith('lakh') || key.startsWith('lac')) value *= 100000;
    else if (key.startsWith('crore')) value *= 10000000;
  }
  return value;
}

/**
 * Find all numeric candidates in the text with their positions and whether they carry a
 * currency marker. Quantities ("2 kg"), times ("10 pm", "10:30") and ordinals ("5th") are skipped.
 */
function findAmountCandidates(text) {
  const candidates = [];
  const regex = new RegExp(
    String.raw`(${CURRENCY_PREFIX}\s*)?${NUMBER_PATTERN}${SCALE_PATTERN}(\s*${CURRENCY_SUFFIX})?`,
    'giu',
  );
  let m;
  while ((m = regex.exec(text)) !== null) {
    const [full, prefix, raw, scale, suffix] = m;
    const start = m.index;
    const end = start + full.length;
    const before = text.slice(0, start);
    const after = text.slice(end);

    // Skip digits glued to letters on the left (e.g. "box8", "a2b", "ps5") unless a currency prefix was matched.
    if (!prefix && /[\p{L}]$/u.test(before)) continue;
    // Skip numbers glued to letters on the right ("5th", "2kg" handled below via unit check).
    const glued = after.match(/^([\p{L}%]+)/u);
    if (glued && !suffix && !scale) {
      if (NON_AMOUNT_UNITS.has(glued[1].toLowerCase())) continue;
      continue;
    }
    // Times like 10:30 or dates like 12/05.
    if (/^[:/]\d/.test(after) || /\d[:/]$/.test(before)) continue;
    if (!suffix && !scale) {
      const nextWord = after.match(/^\s+([\p{L}%.]+)/u);
      if (nextWord && NON_AMOUNT_UNITS.has(nextWord[1].toLowerCase().replace(/\.$/, ''))) continue;
    }
    // Something like "flat 302", "room 12", "table 4" - an identifier, not a price.
    if (!prefix && /(?:^|\s)(?:flat|room|table|seat|gate|platform|route|no\.?|number|#)\s*$/iu.test(before)) continue;

    const value = toNumber(raw, scale);
    if (value === null || value <= 0) continue;
    candidates.push({ value, start, end, hasCurrency: Boolean(prefix || suffix) });
  }
  return candidates;
}

// ---------------------------------------------------------------------------
// Relative dates
// ---------------------------------------------------------------------------

const RELATIVE_DATES = [
  { regex: /(?<![\p{L}])day\s+before\s+yesterday(?![\p{L}])/iu, offset: -2 },
  { regex: /(?<![\p{L}])yesterday(?:'s)?(?![\p{L}])/iu, offset: -1 },
  { regex: /(?<![\p{L}])(?:last\s+night)(?![\p{L}])/iu, offset: -1 },
  { regex: /(?<![\p{L}])today(?:'s)?(?![\p{L}])/iu, offset: 0 },
];

// ---------------------------------------------------------------------------
// Description cleanup
// ---------------------------------------------------------------------------

const LEADING_FILLERS = /^(?:(?:i|we)\s+)?(?:have\s+)?(?:just\s+)?(?:paid|payed|pay|spent|spend|gave|give|bought|buy|purchased|ordered|order|got|added?|log|logged|expense|expenses)(?![\p{L}])\s*/iu;
const EDGE_PREPOSITIONS = /^(?:for|on|at|to|of|from|in|towards|with|by|via|the|a|an|and|-|–|:|,)(?![\p{L}])\s*|\s*(?<![\p{L}])(?:for|on|at|to|of|from|in|towards|with|by|via|the|a|an|and|-|–|:|,)$/iu;
const CURRENCY_WORDS = /(?<![\p{L}])(?:rs\.?|inr|rupees?|bucks)(?![\p{L}])|₹|\/-/giu;

const TIME_OF_DAY = /(?<![\p{L}\p{N}])\d{1,2}(?::\d{2})?\s*(?:am|pm)(?![\p{L}])|(?<![\p{N}])\d{1,2}:\d{2}(?![\p{N}])/giu;

export function cleanDescription(text) {
  let s = String(text || '').replace(CURRENCY_WORDS, ' ').replace(TIME_OF_DAY, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  let prev;
  do {
    prev = s;
    s = s.replace(LEADING_FILLERS, '').trim();
    s = s.replace(EDGE_PREPOSITIONS, '').trim();
    s = s.replace(/^[\s,.;:!-]+|[\s,.;:!-]+$/g, '').trim();
  } while (s !== prev);
  s = s.replace(/\s+([,.;:!])/g, '$1');
  if (s.length > 200) s = s.slice(0, 200).trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Parse a phrase like "Swiggy dinner 480", "Paid 1200 for petrol", "Vegetables 250",
 * "yesterday uber 2.5k" or "four hundred eighty for zomato".
 *
 * Returns { amount, description, category, matched_keywords, date_offset_days }.
 * amount is null if no price could be found.
 */
export function parseExpenseText(input) {
  const original = String(input || '').replace(/\s+/g, ' ').trim();
  if (!original) {
    return { amount: null, description: '', category: DEFAULT_CATEGORY, matched_keywords: [], date_offset_days: 0 };
  }

  let text = wordsToDigits(original);

  // Relative date words.
  let dateOffset = 0;
  for (const { regex, offset } of RELATIVE_DATES) {
    if (regex.test(text)) {
      dateOffset = offset;
      text = text.replace(regex, ' ');
      break;
    }
  }

  // Pick the amount: currency-tagged numbers win; otherwise the largest plain number.
  const candidates = findAmountCandidates(text);
  let chosen = null;
  const tagged = candidates.filter((c) => c.hasCurrency);
  const pool = tagged.length ? tagged : candidates;
  for (const c of pool) {
    if (!chosen || c.value > chosen.value) chosen = c;
  }

  let descriptionSource = text;
  if (chosen) {
    descriptionSource = `${text.slice(0, chosen.start)} ${text.slice(chosen.end)}`;
  }
  const description = cleanDescription(descriptionSource);
  const { category, matched } = categorize(`${description} ${original}`);

  return {
    amount: chosen ? roundMoney(chosen.value) : null,
    description,
    category,
    matched_keywords: matched,
    date_offset_days: dateOffset,
  };
}

export function isValidCategory(category) {
  return CATEGORIES.includes(category);
}

/** Case-insensitive lookup so "dining out" or "groceries" from a client maps to the canonical name. */
export function normalizeCategory(category) {
  if (typeof category !== 'string') return null;
  const wanted = category.trim().toLowerCase();
  if (!wanted) return null;
  return CATEGORIES.find((c) => c.toLowerCase() === wanted) || null;
}
