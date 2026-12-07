// Natural-language expense parsing and keyword-based auto-categorization.
// One parser for the Worker, the page and the tests: pure functions with no Worker or DOM APIs.

import { CATEGORIES, DEFAULT_CATEGORY } from './constants.js';
import { INDIAN_KEYWORDS } from './keywords-india.js';

export { CATEGORIES, DEFAULT_CATEGORY };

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
      // Dishes that are almost always bought ready-made
      'biryani', 'pizza', 'burger', 'dosa', 'idli', 'thali', 'momos', 'momo', 'sandwich', 'shawarma',
      'kebab', 'tandoori', 'tikka', 'shake', 'milkshake', 'smoothie',
    ],
    normal: [
      'restaurant', 'restro', 'cafe', 'café', 'dinner', 'lunch', 'breakfast', 'brunch', 'takeaway', 'takeout',
      'dine', 'dining', 'dine out', 'eating out', 'ate out', 'food delivery', 'food order',
      'vada', 'chai', 'tea', 'coffee', 'juice', 'snacks', 'snack', 'ice cream',
      'icecream', 'dessert', 'desserts', 'bakery', 'cake', 'pastry', 'beer', 'bar', 'pub', 'drinks', 'cocktails',
      'street food', 'chaat', 'pani puri', 'golgappa', 'samosa',
      'rolls', 'noodles', 'manchurian', 'canteen', 'mess', 'tiffin', 'meal', 'meals',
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
      'gas', 'gas bill', 'gas cylinder', 'cylinder', 'lpg', 'piped gas', 'internet', 'wifi', 'wi-fi', 'broadband',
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
      // Common medicine brands
      'dolo', 'crocin', 'calpol', 'combiflam', 'paracetamol',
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
// Normalisation
// ---------------------------------------------------------------------------

/** NFKC, Devanagari and Gujarati digits to ASCII, single spaces, trimmed. */
export function normalizeText(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/[૦-૯]/g, (d) => String(d.charCodeAt(0) - 0x0AE6))
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Number words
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

/** Names that contain number words but are not numbers. They stay as words. */
export const PROTECTED_NUMBER_PHRASES = [
  'one plus', 'seven eleven', 'five star', 'two wheeler', 'three wheeler', 'four wheeler', 'hundred feet',
  'fifty fifty',
];
const PROTECTED_RE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:${PROTECTED_NUMBER_PHRASES.map((p) => p.replace(/\s+/g, String.raw`\s+`)).join('|')})(?![\p{L}\p{N}])`,
  'giu',
);
const TOKEN_RE = /\p{L}+(?:-\p{L}+)*|\d+(?:,\d+)*(?:\.\d+)?/gu;
const DECIMAL_WORDS = new Set(['point', 'dot']);

const isUnit = (v) => v >= 0 && v <= 9;
const isTens = (v) => v >= 20 && v % 10 === 0;

/** Today's rule for runs with a scale word: "two thousand and fifty" is 2050. */
function scaledValue(flat) {
  let total = 0;
  let current = 0;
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
    if (w === 'hundred') current = (current || 1) * 100;
    else if (w in MULTIPLIERS) {
      total += (current || 1) * MULTIPLIERS[w];
      current = 0;
    }
  }
  return total + current;
}

/**
 * Value of a run of number words, or null to leave the run as words.
 * Without a scale word: "five five zero" is 550, "two fifty" is 250, "eleven ninety nine" is 1199,
 * "twenty one" is 21. With one, today's additive rule applies.
 */
function runValue(words, followsDigits) {
  const flat = words.filter((w) => w !== 'and');
  const hasSmall = flat.some((w) => w in SMALL_NUMBERS);
  const hasScale = flat.some((w) => w in MULTIPLIERS);
  // A bare scale word right after digits ("1.5 lakh", "2 thousand") is left for the amount regex;
  // on its own ("hundred rupees") it stands for 1 x that scale.
  if (!hasSmall && followsDigits) return null;
  if (hasScale) return scaledValue(flat);

  const values = flat.map((w) => SMALL_NUMBERS[w]);
  if (values.length >= 2 && values.every(isUnit)) return Number(values.join(''));

  const groups = [];
  for (const v of values) {
    const last = groups[groups.length - 1];
    if (last && last.open && v >= 1 && v <= 9) {
      last.value += v;
      last.open = false;
    } else {
      groups.push({ value: v, open: isTens(v) });
    }
  }
  if (groups.length === 2 && groups[1].value >= 10) return groups[0].value * 100 + groups[1].value;
  return values.reduce((sum, v) => sum + v, 0);
}

/**
 * Replace runs of English number words with digits, so dictated amounts parse like typed ones.
 * Handles spoken decimals ("twelve fifty point five zero" is 1250.50, "1250 point 50" is 1250.50)
 * and leaves protected names ("seven eleven", "one plus") alone.
 */
export function wordsToDigits(text) {
  const src = String(text ?? '');
  const tokens = [];
  for (const m of src.matchAll(TOKEN_RE)) {
    tokens.push({ raw: m[0], lower: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  const protectedSpans = [...src.matchAll(PROTECTED_RE)].map((m) => [m.index, m.index + m[0].length]);
  const isProtected = (t) => protectedSpans.some(([s, e]) => t.start >= s && t.end <= e);
  const isDigits = (k) => /^\d/.test(tokens[k].raw);
  const parts = (k) => tokens[k].lower.split('-');
  const isNumberWord = (k) => k < tokens.length && !isDigits(k) && !isProtected(tokens[k])
    && parts(k).every((p) => p in SMALL_NUMBERS || (p in MULTIPLIERS && p !== 'k'));
  const adjacent = (a, b) => b < tokens.length && /^\s+$/.test(src.slice(tokens[a].end, tokens[b].start));
  const smallValue = (k) => (isNumberWord(k) && parts(k).length === 1 && parts(k)[0] in SMALL_NUMBERS
    ? SMALL_NUMBERS[parts(k)[0]] : null);

  // Decimal part after "point" or "dot" at index k, as { digits, last } or null.
  const decimalAt = (k) => {
    if (k >= tokens.length || !DECIMAL_WORDS.has(tokens[k].lower) || !adjacent(k - 1, k) || !adjacent(k, k + 1)) return null;
    const next = k + 1;
    if (isDigits(next)) return /^\d{1,2}$/.test(tokens[next].raw) ? { digits: tokens[next].raw, last: next } : null;
    if (!isNumberWord(next)) return null;
    const p = parts(next);
    if (p.length === 2 && isTens(SMALL_NUMBERS[p[0]]) && SMALL_NUMBERS[p[1]] >= 1 && SMALL_NUMBERS[p[1]] <= 9) {
      return { digits: String(SMALL_NUMBERS[p[0]] + SMALL_NUMBERS[p[1]]), last: next };
    }
    const v1 = smallValue(next);
    if (v1 === null) return null;
    const v2 = adjacent(next, next + 1) ? smallValue(next + 1) : null;
    if (isUnit(v1)) {
      if (v2 !== null && isUnit(v2)) return { digits: `${v1}${v2}`, last: next + 1 };
      return { digits: String(v1), last: next };
    }
    if (isTens(v1) && v2 !== null && v2 >= 1 && v2 <= 9) return { digits: String(v1 + v2), last: next + 1 };
    return { digits: String(v1), last: next };
  };

  const edits = [];
  const numeric = new Set(); // token indices that end up as digits in the output
  let i = 0;
  while (i < tokens.length) {
    if (isNumberWord(i)) {
      const words = [];
      let j = i;
      while (j < tokens.length) {
        if (j > i && !adjacent(j - 1, j)) break;
        if (isNumberWord(j)) {
          words.push(...parts(j));
          j += 1;
        } else if (j > i && tokens[j].lower === 'and' && isNumberWord(j + 1) && adjacent(j, j + 1)) {
          words.push('and');
          j += 1;
        } else break;
      }
      const followsDigits = i > 0 && adjacent(i - 1, i) && numeric.has(i - 1);
      const value = runValue(words, followsDigits);
      if (value === null) {
        i = j;
        continue;
      }
      let out = String(value);
      let last = j - 1;
      const dec = decimalAt(j);
      if (dec) {
        out += `.${dec.digits}`;
        last = dec.last;
      }
      edits.push({ start: tokens[i].start, end: tokens[last].end, text: out });
      numeric.add(last);
      i = last + 1;
      continue;
    }
    if (isDigits(i)) {
      numeric.add(i);
      const dec = tokens[i].raw.includes('.') ? null : decimalAt(i + 1);
      if (dec) {
        edits.push({ start: tokens[i].start, end: tokens[dec.last].end, text: `${tokens[i].raw}.${dec.digits}` });
        numeric.add(dec.last);
        i = dec.last + 1;
        continue;
      }
    }
    i += 1;
  }

  let out = '';
  let pos = 0;
  for (const e of edits) {
    out += src.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + src.slice(pos);
}

// ---------------------------------------------------------------------------
// Amount candidates
// ---------------------------------------------------------------------------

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
// Rule 4: amount regex with boundaries around the currency words
const AMOUNT_SOURCE = String.raw`((?<![\p{L}\p{N}])${CURRENCY_PREFIX}\s*)?${NUMBER_PATTERN}${SCALE_PATTERN}(\s*${CURRENCY_SUFFIX}(?![\p{L}]))?`;

// Rule 4: month names, tested on the text before and after a bare number
const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
const MONTH_BEFORE = new RegExp(String.raw`(?<![\p{L}])${MONTH}\.?\s*$`, 'iu');
const MONTH_AFTER = new RegExp(String.raw`^\s+${MONTH}(?![\p{L}])`, 'iu');
const PAY_VERB_BEFORE = /(?:^|\s)(?:paid|payed|pay|spent|spend|gave|give|cost|costs|charged|worth)\s*$/iu;
const BARE_TIME = /(?<![\p{N}:])(\d{1,2}):(\d{2})(?![\p{N}:])(?!\s*(?:am|pm))/giu;

// Rule 5: list separators, tested on the text between two neighbouring candidates
const LIST_SEPARATOR = /,|;|\+|&|(?<![\p{L}])(?:and|plus)(?![\p{L}])/iu;

// Rule 8: exported, also used by voice-commands.js
export const END_COMMAND = /(?:^|\s)(?:(?:ok(?:ay)?\s+)?done(?:\s+done)*|(?:end|and)[\s-]*note)[\s.,!?]*$/iu;

const IDENTIFIER_BEFORE = /(?:^|\s)(?:flat|room|table|seat|gate|platform|route|no\.?|number|#)\s*$/iu;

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
 * Every number in the text that could be the price, in reading order:
 * { value, start, end, raw, hasCurrency, hasScale, idLike, afterPayVerb }.
 * Quantities ("2 kg"), times ("10:30"), ordinals ("5th"), identifiers ("flat 302"),
 * dates ("5 dec") and years ("dec 2026") are skipped.
 */
function findAmountCandidates(text) {
  const candidates = [];
  const regex = new RegExp(AMOUNT_SOURCE, 'giu');
  let m;
  while ((m = regex.exec(text)) !== null) {
    const [full, prefix, raw, scale, suffix] = m;
    const start = m.index;
    const end = start + full.length;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const bare = !prefix && !suffix && !scale;
    const skip = () => {
      // Release a currency suffix this number captured, so "seat 12 rs 5400" can tag 5400.
      if (suffix) regex.lastIndex = end - suffix.length;
    };

    // Digits glued to letters on the left ("box8", "a2b", "ps5") unless a currency prefix matched.
    if (!prefix && /[\p{L}]$/u.test(before)) { skip(); continue; }
    // Digits glued to letters on the right ("5th", "2kg").
    if (/^[\p{L}%]/u.test(after) && !suffix && !scale) { skip(); continue; }
    // Times like 10:30 or dates like 12/05.
    if (/^[:/]\d/.test(after) || /\d[:/]$/.test(before)) { skip(); continue; }
    if (!suffix && !scale) {
      const nextWord = after.match(/^\s+([\p{L}%.]+)/u);
      if (nextWord && NON_AMOUNT_UNITS.has(nextWord[1].toLowerCase().replace(/\.$/, ''))) { skip(); continue; }
    }
    // "flat 302", "room 12", "table 4": an identifier, not a price.
    if (!prefix && IDENTIFIER_BEFORE.test(before)) { skip(); continue; }
    if (bare) {
      // "5 dec" is a date and "dec 2026" a year.
      if (/^\d{1,2}$/.test(raw) && MONTH_AFTER.test(after)) { skip(); continue; }
      if (/^(?:19|20)\d{2}$/.test(raw) && MONTH_BEFORE.test(before)) { skip(); continue; }
    }

    const value = toNumber(raw, scale);
    if (value === null || value <= 0) { skip(); continue; }
    candidates.push({
      value,
      start,
      end,
      raw: full,
      plain: bare && /^\d+$/.test(raw),
      digits: raw.replace(/\D/g, '').length,
      hasCurrency: Boolean(prefix || suffix),
      hasScale: Boolean(scale),
      idLike: bare && /^\d+$/.test(raw) && raw.length >= 7,
      afterPayVerb: PAY_VERB_BEFORE.test(before),
    });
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

/** Tidies text the parser extracted: drops currency words, times and filler verbs, capitalises. */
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

const samePaise = (a, b) => Math.round(a * 100) === Math.round(b * 100);

function emptyResult(dateOffset = 0) {
  return {
    amount: null,
    description: '',
    category: DEFAULT_CATEGORY,
    matched_keywords: [],
    date_offset_days: dateOffset,
    amount_candidates: [],
    amount_sum: null,
    amount_joined: null,
    amount_ambiguous: false,
    amount_is_sum: false,
  };
}

/**
 * Parse a phrase like "Swiggy dinner 480", "Paid 1200 for petrol", "tea 20, biscuits 10",
 * "yesterday uber 2.5k" or "chai two fifty".
 *
 * Returns { amount, description, category, matched_keywords, date_offset_days, amount_candidates,
 * amount_sum, amount_joined, amount_ambiguous, amount_is_sum }. amount is in rupees, or null.
 *
 * `preferAmount` (rupees) is an amount the caller already fixed. It only decides which numbers
 * leave the description: the matching candidate, both parts of a joined offer, or every number
 * of a list whose total it is.
 */
export function parseExpenseText(input, { preferAmount } = {}) {
  const original = normalizeText(input);
  if (!original) return emptyResult();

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

  const all = findAmountCandidates(text);
  const cands = all.some((c) => !c.idLike) ? all.filter((c) => !c.idLike) : all;
  const tagged = cands.filter((c) => c.hasCurrency);
  let pool = tagged.length ? tagged : cands;
  let timeFallback = false;

  if (all.length === 0) {
    const times = [...text.matchAll(BARE_TIME)];
    if (times.length === 1) {
      const t = times[0];
      pool = [{
        value: Number(t[1]) * 100 + Number(t[2]),
        start: t.index,
        end: t.index + t[0].length,
        raw: t[0],
        plain: false,
        hasCurrency: false,
        hasScale: false,
        idLike: false,
        afterPayVerb: false,
      }];
      timeFallback = true;
    }
  }

  // Joined offer: "4 80" may be 480 said with a pause. It is offered and never chosen.
  let joined = null;
  for (let k = 0; k + 1 < pool.length; k += 1) {
    const a = pool[k];
    const b = pool[k + 1];
    if (text.slice(a.end, b.start) === ' ' && a.plain && b.plain && a.digits <= 2 && b.digits === 2) {
      joined = { value: a.value * 100 + b.value, parts: [a, b] };
      break;
    }
  }

  const total = pool.length >= 2 ? roundMoney(pool.reduce((s, c) => s + c.value, 0)) : null;
  let chosen = [];
  let amount = null;
  let isSum = false;
  if (pool.length === 1) {
    chosen = [pool[0]];
  } else if (pool.length > 1) {
    const isList = pool.slice(1).every((c, k) => LIST_SEPARATOR.test(text.slice(pool[k].end, c.start)));
    const payVerb = pool.find((c) => c.afterPayVerb);
    if (isList) {
      chosen = pool;
      isSum = true;
    } else if (payVerb) {
      chosen = [payVerb];
    } else {
      const last = pool[pool.length - 1];
      const largest = pool.reduce((best, c) => (c.value > best.value ? c : best), pool[0]);
      const smallCount = Number.isInteger(last.value) && last.value < 10 && !last.hasCurrency && !last.hasScale;
      chosen = [smallCount && largest.value >= last.value * 10 ? largest : last];
    }
  }
  if (chosen.length) amount = isSum ? total : roundMoney(chosen[0].value);

  // Caller-fixed amount (C2): strip the numbers that make up the caller's amount instead.
  let strip = chosen;
  const prefer = typeof preferAmount === 'number' && Number.isFinite(preferAmount) && preferAmount > 0 ? preferAmount : null;
  if (prefer !== null && !(amount !== null && samePaise(amount, prefer))) {
    const match = all.find((c) => samePaise(c.value, prefer));
    if (match) {
      strip = [match];
      amount = roundMoney(prefer);
      isSum = false;
    } else if (joined && samePaise(joined.value, prefer)) {
      strip = joined.parts;
      amount = roundMoney(prefer);
      isSum = false;
    } else if (total !== null && samePaise(total, prefer)) {
      strip = pool;
      amount = total;
      isSum = true;
    }
  }

  // End command (K4, K5): "Swiggy 480 done" drops "done" once every chosen amount comes before it.
  let cutAt = text.length;
  const end = text.match(END_COMMAND);
  if (end && strip.length && strip.every((c) => c.end <= end.index)) cutAt = end.index;

  let descriptionSource = '';
  let pos = 0;
  for (const c of [...strip].sort((a, b) => a.start - b.start)) {
    if (c.start >= cutAt) break;
    descriptionSource += `${text.slice(pos, c.start)} `;
    pos = c.end;
  }
  descriptionSource += text.slice(pos, Math.max(pos, cutAt));

  const description = cleanDescription(descriptionSource);
  const { category, matched } = categorize(`${description} ${original}`);

  const candidates = [];
  for (const c of pool) {
    const v = roundMoney(c.value);
    if (!candidates.some((x) => samePaise(x, v))) candidates.push(v);
  }

  return {
    amount,
    description,
    category,
    matched_keywords: matched,
    date_offset_days: dateOffset,
    amount_candidates: candidates,
    amount_sum: total,
    amount_joined: joined ? joined.value : null,
    amount_ambiguous: pool.length > 1 || joined !== null || timeFallback,
    amount_is_sum: isSum,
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
