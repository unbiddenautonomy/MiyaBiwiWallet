// Indian vocabulary for auto-categorization: Hindi and Gujarati (romanized) names for produce
// and staples, Indian dishes, street food and sweets, and popular snack, chocolate and drink brands.
// Several spellings are listed because typed and dictated text varies ("pav"/"pao"/"paav").
// Merged into the main keyword map in parser.js, with the same strong/normal/weak weights.

export const INDIAN_KEYWORDS = {
  Groceries: {
    strong: [
      // Chocolate, biscuit, snack and drink brands usually bought at a shop
      'toblerone', 'ferrero', 'ferrero rocher', 'kinder', 'kinder joy', 'nutella', 'lindt', 'cadbury',
      'dairy milk', 'dairymilk', 'dairy milk silk', 'cadbury silk', 'bournville', 'kitkat', 'kit kat', 'munch',
      'perk', 'gems', 'snickers', 'mars', 'bounty', 'galaxy chocolate', "hershey's", 'hersheys', 'm&ms', "m&m's",
      'amul', 'amul butter', 'amul milk', 'gokul', 'aavin', 'parle', 'parle-g', 'parle g', 'britannia',
      'good day', 'marie gold', 'oreo', 'hide and seek', 'bourbon', 'monaco', 'krackjack', 'jim jam',
      'dark fantasy', 'unibic', 'sunfeast', 'lays', "lay's", 'kurkure', 'bingo', 'uncle chips', 'pringles',
      'doritos', 'balaji wafers', 'balaji', 'gopal namkeen', 'bikaji', 'maggi', 'yippee', 'top ramen',
      'kissan', 'nestle', 'nescafe', 'bru', 'tata tea', 'wagh bakri', 'red label', 'brooke bond',
      'society tea', 'tata salt', 'fortune oil', 'saffola', 'aashirvaad', 'pillsbury', 'mdh', 'everest masala',
      'catch masala', 'coke', 'coca-cola', 'coca cola', 'pepsi', 'thums up', 'thumsup', 'sprite', 'limca',
      'fanta', 'mirinda', 'maaza', 'frooti', 'slice mango', 'slice drink', 'appy fizz', 'red bull', 'bisleri', 'kinley',
      'aquafina', 'paper boat', 'real juice', 'tropicana', 'kwality walls', "kwality wall's", 'vadilal',
      'havmor', 'osia', 'kariyana', 'kariyanu',
    ],
    normal: [
      // Vegetables (English / Hindi / Gujarati / Marathi)
      'aloo', 'aaloo', 'alu', 'batata', 'pyaz', 'pyaaz', 'piyaz', 'kanda', 'dungri', 'tamatar', 'tameta',
      'bhindi', 'bhinda', 'okra', 'ladyfinger', 'lady finger', 'baingan', 'baigan', 'ringan', 'ringna',
      'brinjal', 'eggplant', 'lauki', 'dudhi', 'doodhi', 'ghiya', 'bottle gourd', 'tinda', 'karela',
      'karele', 'bitter gourd', 'kakdi', 'kakadi', 'kheera', 'khira', 'cucumber', 'gobi', 'gobhi',
      'phool gobi', 'patta gobi', 'kobi', 'cabbage', 'cauliflower', 'palak', 'spinach', 'methi',
      'dhaniya', 'dhania', 'kothmir', 'kothmiri', 'coriander', 'pudina', 'phudina', 'fudino', 'mint',
      'mirchi', 'marcha', 'chilli', 'chillies', 'chili', 'green chilli', 'adrak', 'aadu', 'ginger',
      'lehsun', 'lahsun', 'lasun', 'lasan', 'garlic', 'nimbu', 'limbu', 'lemon', 'lemons', 'gajar',
      'gajjar', 'carrot', 'carrots', 'mooli', 'mula', 'radish', 'shimla mirch', 'capsicum', 'matar',
      'mutter', 'vatana', 'peas', 'beans', 'fansi', 'french beans', 'gavar', 'guvar', 'gwar', 'turai',
      'turiya', 'tori', 'parwal', 'parval', 'arbi', 'arvi', 'sakarkand', 'shakarkandi', 'shakkariya',
      'sweet potato', 'suran', 'jimikand', 'yam', 'kaddu', 'kolu', 'pumpkin', 'mushroom', 'mushrooms',
      'makai', 'bhutta', 'sweet corn', 'drumstick', 'drumsticks', 'saragva', 'sargva', 'sahjan',
      'tindora', 'tindola', 'kundru', 'ivy gourd', 'beetroot', 'chukandar', 'broccoli', 'lettuce',
      'zucchini', 'sprouts', 'shaak', 'shak', 'shakbhaji', 'sabzi mandi', 'mandi', 'sabziwala',
      'subziwala', 'leafy vegetables',
      // Fruits
      'kela', 'kelu', 'kele', 'seb', 'safarjan', 'aam', 'keri', 'kairi', 'santra', 'santre', 'narangi',
      'orange', 'oranges', 'mosambi', 'musambi', 'sweet lime', 'angoor', 'angur', 'draksh', 'grapes',
      'anar', 'dadam', 'pomegranate', 'papita', 'papaiya', 'papaya', 'chikoo', 'chiku', 'sapota',
      'amrood', 'amrud', 'jamfal', 'guava', 'tarbuj', 'tarbooj', 'tadbuch', 'watermelon', 'kharbuja',
      'kharbooja', 'shakkar teti', 'muskmelon', 'ananas', 'pineapple', 'nashpati', 'pear', 'jamun',
      'sitafal', 'custard apple', 'nariyal', 'naryal', 'tender coconut', 'strawberry', 'strawberries',
      'kiwi', 'dragon fruit', 'lichi', 'litchi', 'avocado', 'khajur', 'dates', 'anjeer', 'anjir', 'figs',
      'phal', 'fal', 'fruitwala', 'fruit wala',
      // Staples, dairy, spices, dry fruits
      'chawal', 'chokha', 'basmati', 'gehu', 'gehun', 'ghau', 'aata', 'besan', 'sooji', 'suji', 'rava',
      'rawa', 'maida', 'toor dal', 'tuvar dal', 'tur dal', 'arhar', 'moong', 'moong dal', 'mag', 'masoor',
      'chana', 'chana dal', 'urad', 'urad dal', 'rajma', 'kabuli chana', 'makhana', 'mamra', 'kurmura',
      'murmura', 'singdana', 'mungfali', 'moongfali', 'peanuts', 'groundnut', 'til', 'sesame', 'jeera',
      'jiru', 'cumin', 'haldi', 'halad', 'turmeric', 'mirch powder', 'chilli powder', 'rai', 'mustard seeds',
      'hing', 'asafoetida', 'elaichi', 'cardamom', 'laung', 'lavang', 'clove', 'cloves', 'dalchini',
      'cinnamon', 'kesar', 'saffron', 'gud', 'gur', 'jaggery', 'shakkar', 'khand', 'cheeni', 'chini',
      'namak', 'meethu', 'tel', 'sing tel', 'groundnut oil', 'mustard oil', 'sarson tel', 'makhan', 'maakhan',
      'chaas', 'chhash', 'chhaas', 'buttermilk', 'doodh', 'dudh', 'doodhwala', 'dudhwala', 'malai', 'anda',
      'ande', 'pav', 'pao', 'paav', 'bun', 'buns', 'kaju', 'cashew', 'cashews', 'badam', 'almond', 'almonds',
      'akhrot', 'walnut', 'walnuts', 'kishmish', 'raisins', 'pista', 'pistachio', 'dry fruits', 'dryfruits',
      'chai patti', 'tea leaves', 'tea bags', 'sabudana', 'papad', 'achar', 'pickle', 'pickles', 'jam',
      'ketchup', 'sauce', 'noodles packet', 'instant noodles',
      // Packaged snacks
      'chocolate', 'chocolates', 'choco', 'biscuit', 'biscuits', 'cookies', 'chips', 'wafers', 'namkeen',
      'farsan', 'bhujia', 'sev', 'chevdo', 'chevda', 'chivda', 'gathiya', 'ganthiya', 'khakhra', 'khakra',
      'cold drink', 'cold drinks', 'soft drink', 'soft drinks', 'soda', 'water bottle', 'mineral water',
      'candy', 'toffee', 'toffees',
    ],
    weak: ['bhaji', 'sabji wala', 'store'],
  },
  'Dining Out': {
    strong: [
      // Street food and dishes (multi-word phrases outweigh their ingredient words)
      'pav bhaji', 'pao bhaji', 'paav bhaji', 'vada pav', 'vada pao', 'wada pav', 'vadapav', 'misal pav',
      'misal', 'dabeli', 'bhel', 'bhel puri', 'bhelpuri', 'sev puri', 'sevpuri', 'dahi puri', 'ragda pattice',
      'ragda', 'puchka', 'pakodi', 'kachori', 'pakora', 'pakoda', 'pakode', 'bhajiya', 'bhajia', 'bhajji',
      'dhokla', 'khaman', 'khandvi', 'fafda', 'jalebi', 'fafda jalebi', 'handvo', 'thepla', 'undhiyu',
      'dal dhokli', 'khichdi', 'khichadi', 'kadhi', 'sev tameta', 'sev tamatar', 'chole bhature',
      'chhole bhature', 'chole kulche', 'chole', 'chhole', 'paratha', 'parantha', 'aloo paratha',
      'paneer tikka', 'paneer butter masala', 'butter chicken', 'dal makhani', 'naan', 'kulcha', 'pulao',
      'fried rice', 'chowmein', 'chow mein', 'hakka noodles', 'manchow', 'frankie', 'kathi roll',
      'uttapam', 'medu vada', 'upma', 'poha', 'masala dosa', 'sambar', 'appam', 'pongal', 'puttu',
      'dal baati', 'litti chokha', 'rajma chawal', 'chole chawal', 'pani puri', 'golgappe', 'gol gappe',
      'lassi', 'falooda', 'faluda', 'kulfi', 'rabdi', 'gola', 'barf gola', 'ice gola', 'chuski',
      'sugarcane juice', 'ganne ka ras', 'sherdi no ras', 'nimbu pani', 'shikanji', 'masala chai',
      'cutting chai', 'kadak chai', 'filter coffee', 'cold coffee', 'maggi point',
      // Sweets (mithai)
      'mithai', 'sweet shop', 'gulab jamun', 'rasgulla', 'rasogolla', 'rasmalai', 'ras malai', 'kaju katli',
      'kaju katri', 'barfi', 'burfi', 'ladoo', 'laddu', 'laddoo', 'peda', 'penda', 'halwa', 'gajar halwa',
      'mohanthal', 'shrikhand', 'basundi', 'ghevar', 'soan papdi', 'sohan papdi', 'sandesh', 'mysore pak',
      'imarti', 'malpua', 'kheer', 'modak', 'gujiya', 'ghughra', 'sukhdi', 'chikki',
      // Restaurant chains popular in India
      'sagar ratna', 'shree thaker', 'rajdhani thali', 'agashiye', 'kailash parbat', 'mainland china',
      'wow china', 'burger singh', 'goli vada pav', 'jumbo king', 'keventers', 'chai sutta bar', 'giani',
      "la pino'z", 'la pinoz', 'us pizza', 'oven story', 'biryani by kilo', 'rolls mania', 'hocco',
      'jassi de parathe', 'honest restaurant', 'havmor restaurant',
    ],
    normal: [
      'nashta', 'nasta', 'khana', 'jaman', 'jamvanu', 'tiffin service', 'dhaba', 'bhojanalay', 'thela',
      'lari', 'street food', 'roti', 'rotli', 'puri', 'poori', 'biryani', 'kebab', 'tikka', 'sweets',
    ],
    weak: [],
  },
  'Transport & Fuel': {
    strong: ['gsrtc', 'brts', 'amts', 'ahmedabad metro', 'surat metro', 'pune metro', 'chalo bus', 'ola auto', 'uber auto'],
    normal: ['riksha', 'rikshaw', 'chakda', 'chhakda', 'local train', 'train pass', 'railway pass', 'bus pass', 'st bus', 'gaadi bhada', 'rickshaw bhada'],
    weak: [],
  },
  'Bills & Utilities': {
    strong: ['mgvcl', 'ugvcl', 'pgvcl', 'dgvcl', 'adani gas', 'gujarat gas', 'torrent gas', 'tata power ddl', 'bsnl fiber'],
    normal: ['bijli', 'bijli bill', 'light bill', 'pani bill', 'paani bill', 'gas no bill', 'cable wala'],
    weak: [],
  },
  'Health & Medical': {
    strong: ['dawakhana', 'davakhana', 'jan aushadhi'],
    normal: ['dawai', 'dawa', 'dava', 'davai', 'goli', 'goliyan', 'medical store', 'vaid', 'ayurvedic', 'homeopathy', 'homeopathic'],
    weak: [],
  },
  Shopping: {
    strong: ['reliance trends', 'v-mart', 'vmart', 'style union', 'max store', 'zudio store', 'westside store', 'pothys', 'nalli'],
    normal: ['kapde', 'kapda', 'kapdu', 'kapda wala', 'joote', 'joota', 'juta', 'chappal', 'chaniya choli', 'chaniyo', 'dupatta', 'salwar', 'salwar kameez', 'suit piece', 'bangles', 'chudi', 'bindi'],
    weak: [],
  },
  'Home & Rent': {
    strong: [],
    normal: ['bhada', 'ghar bhada', 'kiraya', 'kiraaya', 'dhobi', 'istri', 'istriwala', 'press wala', 'kaamwali', 'kamwali', 'bai salary', 'safai', 'bartan', 'vasan', 'plumber bhai'],
    weak: [],
  },
  Entertainment: {
    strong: ['garba pass', 'navratri pass', 'jio cinema'],
    normal: ['garba', 'navratri', 'mela', 'picture', 'cinema hall', 'natak', 'pikchar'],
    weak: [],
  },
};
