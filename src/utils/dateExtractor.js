/**
 * Algoritmus-alapú dátum/határidő kinyerő.
 * Megpróbál dátumot felismerni a szövegből – Claude hívás nélkül.
 * Ha nem sikerül, null-t ad vissza.
 */

const MONTH_HU = {
  'jan': 1, 'január': 1, 'feb': 2, 'február': 2,
  'már': 3, 'március': 3, 'ápr': 4, 'április': 4,
  'máj': 5, 'május': 5, 'jún': 6, 'június': 6,
  'júl': 7, 'július': 7, 'aug': 8, 'augusztus': 8,
  'szep': 9, 'szeptember': 9, 'okt': 10, 'október': 10,
  'nov': 11, 'november': 11, 'dec': 12, 'december': 12
};

/**
 * Visszaad egy Date objektumot ha talál dátumot a szövegben, egyébként null.
 */
function extractDeadline(text) {
  const lower = text.toLowerCase();
  const now = new Date();

  // "holnap"
  if (/\bholnap\b/.test(lower)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 1);
    return toDateOnly(d);
  }

  // "ma"
  if (/\bma\b/.test(lower)) {
    return toDateOnly(now);
  }

  // "jövő héten"
  if (/j[öo]v[őo]\s*h[eé]ten/.test(lower)) {
    const d = new Date(now);
    d.setDate(d.getDate() + 7);
    return toDateOnly(d);
  }

  // "X napon belül" / "X nap múlva"
  const napMatch = lower.match(/(\d+)\s*nap(?:on bel[üu]l|ra|ig|ba|m[uú]lva|ot)/);
  if (napMatch) {
    const d = new Date(now);
    d.setDate(d.getDate() + parseInt(napMatch[1]));
    return toDateOnly(d);
  }

  // "X héten belül" / "X hét múlva"
  const hetMatch = lower.match(/(\d+)\s*h[eé]t(?:en bel[üu]l|re|ig|m[uú]lva)/);
  if (hetMatch) {
    const d = new Date(now);
    d.setDate(d.getDate() + parseInt(hetMatch[1]) * 7);
    return toDateOnly(d);
  }

  // "MM.DD" vagy "M.D" pl. "03.31" vagy "3.31"
  const dotMatch = text.match(/\b(\d{1,2})\.(\d{1,2})\b(?!\d)/);
  if (dotMatch) {
    const month = parseInt(dotMatch[1]);
    const day = parseInt(dotMatch[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const year = month < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear();
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  // "YYYY.MM.DD" vagy "YYYY-MM-DD"
  const fullMatch = text.match(/\b(202\d)[.\-](\d{1,2})[.\-](\d{1,2})\b/);
  if (fullMatch) {
    return `${fullMatch[1]}-${String(parseInt(fullMatch[2])).padStart(2, '0')}-${String(parseInt(fullMatch[3])).padStart(2, '0')}`;
  }

  // "március 31" / "március 31-ig" stb.
  for (const [monthStr, monthNum] of Object.entries(MONTH_HU)) {
    const re = new RegExp(monthStr + '\\s*(\\d{1,2})');
    const m = lower.match(re);
    if (m) {
      const day = parseInt(m[1]);
      const year = monthNum < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear();
      return `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Visszaad egy "YYYY-MM-DD" formátumú dátumot egy Date objektumból.
 */
function toDateOnly(d) {
  return d.toISOString().split('T')[0];
}

/**
 * Formatálja a dátumot emberi olvasásra (pl. "március 31.")
 */
function formatDeadline(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('hu-HU', { month: 'long', day: 'numeric', weekday: 'short' });
}

/**
 * Hány nap van a határidőig (negatív = lejárt)
 */
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  const diff = d - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

module.exports = { extractDeadline, formatDeadline, daysUntil };
