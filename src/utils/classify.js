/**
 * Algoritmus-alapú üzenet osztályozó – Claude hívás nélkül.
 * Kategória, prioritás, update-felismerés, waiting_for kinyerés.
 */

// ─── Normalizálás ─────────────────────────────────────────────────────────────
// 1. Kisbetűsít + ékezet eltávolítás
// 2. Dupla karakterek összevonása (feladatott→feladatot, tt→t stb.)
// 3. Írásjelek eltávolítása
// → gergo==gergő, feladatott==feladatot, devizas==devizás
function normalize(str) {
  return (str || '')
    .toLowerCase()
    .replace(/[áàâä]/g, 'a')
    .replace(/[éèêë]/g, 'e')
    .replace(/[íìîï]/g, 'i')
    .replace(/[óòôö]/g, 'o')
    .replace(/[őõ]/g, 'o')
    .replace(/[úùûü]/g, 'u')
    .replace(/[ű]/g, 'u')
    .replace(/([a-z])\1+/g, '$1')   // dupla karakterek: tt→t, ll→l, ss→s
    .replace(/[.,!?;:'"()]/g, '')   // írásjelek
    .replace(/\s+/g, ' ')           // többszörös szóköz
    .trim();
}

// ─── Személyek → Kategória (normalizált kulcsok!) ─────────────────────────────
const PERSON_CATEGORY = {
  // Fejlesztés
  'gergo': 'Fejlesztés',
  // Kollégák → Adminisztráció (belső csapatügy)
  'robi': 'Adminisztráció',
  'melitta': 'Adminisztráció',
  'peti': 'Adminisztráció',
  'peter': 'Adminisztráció',
  'adam': 'Adminisztráció',
};

// ─── Kulcsszavak → Kategória (normalizált kulcsszavak!) ──────────────────────
// Nincs ékezet – a normalize() kezeli. Elég az egyszerű alak.
const CATEGORY_KEYWORDS = {
  'Ügyfél': [
    'ugyfel', 'felhiv', 'telefoal', 'hivj', 'hivom', 'hivd', 'hivja',
    'szamla', 'szerzodes', 'ajanlat', 'arajaanlat', 'megbeszel',
    'talalkoz', 'partner', 'ceg', 'bt.', 'kft.', 'zrt.', 'rt.', 'nyrt.',
    'e-mail', 'emailt', 'levelet', 'level kul', 'ugyfeln',
    'ugyfelnek', 'ugyfelhez', 'ugyfelnel',
    // könyvelői specifikus
    'kalkulator', 'elszamol', 'elszamolas', 'deviza', 'kamat',
    'kolcson', 'kaució', 'kauciо', 'berlet',
  ],
  'Adminisztráció': [
    'nav', 'ado', 'bevallas', 'merleg', 'bizonylat',
    'bank', 'konyvел', 'konyvель', 'konyvel', 'egyenleg',
    'fizetes', 'fizetni', 'hatosag', 'afa', 'szja', 'tbj', 'szocho',
    'kata', 'kiva', 'iparuzesi', 'fokonyv', 'ber', 'berszamfejtes',
    'negyedev', 'eves zaras', 'merlegbeszamolo', 'konyvvizsgalat',
    'audit', 'ellenorzes', 'hataridos', 'iroda', 'irodai',
    'meeting', 'ertekezlet', 'megbeszeles',
  ],
  'Fejlesztés': [
    'fejleszt', 'program', 'szoftver', 'rendszer', 'app', 'applikacio',
    'weblap', 'website', 'kod', 'bug', 'hiba', 'frissit', 'update',
    'deploy', 'szerver', 'adatbazis', 'funkcio', 'feature',
    'api', 'integr', 'automata', 'script', 'bot',
  ],
  'Személyes': [
    'szemelyes', 'privat', 'otthon', 'csalad', 'orvos', 'doktor',
    'szabadsag', 'pihenes', 'nyaralas', 'vakacio', 'beteg',
    'bevasarlas', 'auto', 'rezsi', 'lakas',
  ],
};

// ─── Update kulcsszavak ──────────────────────────────────────────────────────
// Ezeknek MINDENKÉPPEN jelen kell lennie hogy update legyen (ige!)
const EXPLICIT_UPDATE_KEYWORDS = [
  // Első személy
  'felhivtam', 'megoldottam', 'elinteztem', 'megcsinalтam', 'megcsinalтam',
  'elkeszitettem', 'elkuldtem', 'bekuldtem', 'leadtam', 'befejeztem',
  'megtortent', 'talalkoztam', 'megbeszeltuk', 'rendeztem',
  'rendben van', 'sikerult', 'megjott', 'megerkezett',
  'fizettuk', 'kifizettem', 'atutaltam', 'benyujtottam',
  'meglett', 'elkuldve', 'beadva', 'bekuldve', 'done',
  // Harmadik személy
  'megoldott', 'elintezett', 'megcsinalt', 'elkeszitett',
  'elkuldte', 'bekuldte', 'leadta', 'befejezte',
  'talalkoztunk', 'megbeszelte', 'rendezte', 'megfizette', 'atutalta',
  'benyujtotta', 'elkeszult', 'kesz lett',
];

// "minden"-es bulk lezárás – SZÓKOMPONENS alapú (nem exact phrase!)
// Ha van "minden/mindent" ÉS bármely befejező ige → bulk close
const BULK_TRIGGER_WORDS = ['minden', 'mindent', 'mindet'];
const BULK_COMPLETION_VERBS = [
  'megoldot', 'elvegezt', 'elvegezte', 'elvegzet', 'befejezet', 'befejezte',
  'elkeszit', 'elkeszult', 'elintezet', 'elintez', 'megcsinalt', 'megcsinalta',
  'elkuldot', 'beadot', 'leadot', 'kesz', 'megvan', 'rendben',
];

function isBulkUpdateDetect(norm) {
  const hasBulkTrigger = BULK_TRIGGER_WORDS.some(w => norm.includes(w));
  if (!hasBulkTrigger) return false;
  return BULK_COMPLETION_VERBS.some(v => norm.includes(v));
}

// ─── Prioritás kulcsszavak (normalizált) ──────────────────────────────────────
// ─── Prioritás kulcsszavak (normalizált) ──────────────────────────────────────
const HIGH_PRIORITY_KEYWORDS = [
  'surgos', 'azonnal', 'haladektalanul', 'muszaj', 'kotelezo',
  'lejar', 'lejarat', 'hatarrido', 'ma kell', 'mara', 'fontos!',
  'nagyon fontos', 'kritikus', 'vegso hatarido', 'holnapig',
];
const LOW_PRIORITY_KEYWORDS = [
  'majd', 'ha raer', 'mikor lehet', 'nem surgos', 'lassan',
  'otlet', 'hosszu tavon', 'egyszer majd', 'gondolat',
];

// ─── Fő classifier függvény ───────────────────────────────────────────────────
function classify(text) {
  const norm = normalize(text);

  // 1. Bulk update: "minden feladatot" + befejező ige – szókomponens alapú
  const isBulkUpdate = isBulkUpdateDetect(norm);

  // 2. Explicit update: csak ha IGES szó is van benne
  const isExplicitUpdate = EXPLICIT_UPDATE_KEYWORDS.some(kw => norm.includes(kw));

  const isUpdate = isBulkUpdate || isExplicitUpdate;
  let closesDescription = null;
  let bulkCloseAll = false;
  if (isBulkUpdate) {
    bulkCloseAll = true; // jelzi hogy mindenkit le kell zárni
    closesDescription = extractClosesDescription(norm, text);
  } else if (isExplicitUpdate) {
    closesDescription = extractClosesDescription(norm, text);
  }

  // 2. Kategória
  const category = detectCategory(norm);

  // 3. Prioritás
  const priority = detectPriority(norm);

  // 4. Várakozik-e valakire?
  const waitingFor = detectWaitingFor(text); // eredeti szöveggel a szép névért

  // 5. Konfidencia
  const confidence = computeConfidence(norm, category, isUpdate);

  return {
    category,
    priority,
    status: waitingFor ? 'várakozik' : 'nyitott',
    waiting_for: waitingFor,
    clean_content: text.trim().replace(/\s+/g, ' '),
    is_task: !isUpdate,
    is_update: isUpdate,
    bulk_close_all: bulkCloseAll,
    closes_description: closesDescription,
    reason: 'algoritmus',
    _confidence: confidence,
  };
}

function detectCategory(norm) {
  // 1. Személynév (legmagasabb prioritás)
  for (const [name, cat] of Object.entries(PERSON_CATEGORY)) {
    if (norm.includes(name)) return cat;
  }

  // 2. Kulcsszó – legtöbb találat nyer
  const scores = {};
  for (const [cat, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    scores[cat] = keywords.filter(kw => norm.includes(kw)).length;
  }
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] > 0) return best[0];

  return 'Egyéb';
}

function detectPriority(norm) {
  if (HIGH_PRIORITY_KEYWORDS.some(kw => norm.includes(kw))) return 'magas';
  if (LOW_PRIORITY_KEYWORDS.some(kw => norm.includes(kw))) return 'alacsony';
  if (/holnap|jovo heten|\d+\.?\s*nap/.test(norm)) return 'kozepes';
  return 'kozepes';
}

function detectWaitingFor(text) {
  const patterns = [
    /v[aá]r(?:om|unk|ja|ják)?\s+([a-záéíóöőüűA-ZÁÉÍÓÖŐÜŰ][a-záéíóöőüű]+)/,
    /visszajelz[eé]s[te]?\s+([a-záéíóöőüűA-ZÁÉÍÓÖŐÜŰ][a-záéíóöőüű]+)/,
    /([A-ZÁÉÍÓÖŐÜŰ][a-záéíóöőüű]+)\s+v[aá]laszt\s+v[aá]r/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1] && m[1].length > 2) return m[1];
  }
  return null;
}

function extractClosesDescription(norm, original) {
  // Személynevet keres
  for (const name of Object.keys(PERSON_CATEGORY)) {
    if (norm.includes(name)) return name;
  }
  // Első 3 érdemi szó az eredetiből
  return original.split(/\s+/).filter(w => w.length > 3).slice(0, 3).join(' ') || null;
}

function computeConfidence(norm, category, isUpdate) {
  if (isUpdate) return 0.9;
  const personMatch = Object.keys(PERSON_CATEGORY).some(n => norm.includes(n));
  if (personMatch) return 1.0;
  const matchCount = (CATEGORY_KEYWORDS[category] || []).filter(kw => norm.includes(kw)).length;
  if (category === 'Egyéb') return 0.4;
  if (matchCount >= 2) return 0.9;
  if (matchCount === 1) return 0.7;
  return 0.5;
}

module.exports = { classify, normalize };
