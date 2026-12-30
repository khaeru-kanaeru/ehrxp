import type { EmployeeRecord, EmployeeSearchMatch } from '../types';

const MAX_SEARCH_TOKENS = 40;

function normalizeAlphaNum(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates up to 40 bounded lowercase search tokens & progressive prefixes (2..6 chars)
 * from an employee's name, NIK, department, line, email, and phone so Firestore
 * `array-contains` can perform server-side prefix & fuzzy candidate lookup with minimal reads.
 */
export function buildEmployeeSearchTokens(input: {
  nik: string;
  name: string;
  process: string;
  line?: string;
  email?: string;
  phone?: string;
}): string[] {
  const tokens = new Set<string>();
  const add = (tok: string) => {
    const clean = tok.trim().toLowerCase();
    if (clean.length >= 2 && clean.length <= 40 && tokens.size < MAX_SEARCH_TOKENS) {
      tokens.add(clean);
    }
  };

  // 1. Name words + progressive prefixes (2..6 chars + full word)
  const nameWords = normalizeAlphaNum(input.name)
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2);
  for (const w of nameWords) {
    add(w);
    const maxPref = Math.min(w.length, 6);
    for (let len = 2; len <= maxPref; len++) {
      add(w.slice(0, len));
    }
  }

  // 2. NIK exact, stripped, and numeric/part tokens
  const nikRaw = String(input.nik || '').trim().toLowerCase();
  if (nikRaw) {
    add(nikRaw);
    const nikCompact = nikRaw.replace(/[^a-z0-9]/g, '');
    add(nikCompact);
    if (nikCompact.length >= 4) {
      add(nikCompact.slice(-4));
      add(nikCompact.slice(-5));
    }
    nikRaw
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length >= 2)
      .forEach((p) => {
        add(p);
        if (p.length >= 3) add(p.slice(0, 3));
        if (p.length >= 4) add(p.slice(0, 4));
      });
  }

  // 3. Line detail & Department words
  const metaWords = [
    ...normalizeAlphaNum(input.line || '').split(/[\s-]+/),
    ...normalizeAlphaNum(input.process || '').split(/[\s-]+/),
  ].filter((w) => w.length >= 2);
  for (const w of metaWords) {
    add(w);
    if (w.length >= 3) add(w.slice(0, 3));
  }

  // 4. Email local-part & phone last 4 digits
  const emailLocal = String(input.email || '').split('@')[0].toLowerCase().trim();
  if (emailLocal.length >= 3) {
    add(emailLocal.slice(0, 24));
  }
  const phoneDigits = String(input.phone || '').replace(/\D/g, '');
  if (phoneDigits.length >= 4) {
    add(phoneDigits.slice(-4));
  }

  return Array.from(tokens).slice(0, MAX_SEARCH_TOKENS);
}

/**
 * Extracts normalized search keywords for server-side Firestore `array-contains` lookup.
 */
export function extractPrimaryQueryTokens(rawQuery: string): {
  primary: string;
  stem: string;
  words: string[];
} {
  const cleaned = normalizeAlphaNum(rawQuery);
  const words = cleaned.split(/[\s-]+/).filter((w) => w.length >= 2);
  if (words.length === 0) {
    const compact = rawQuery.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    return { primary: compact, stem: compact.slice(0, 3), words: compact ? [compact] : [] };
  }
  // Prefer the longest word (most selective on Firestore server!)
  const sorted = words.slice().sort((a, b) => b.length - a.length);
  const best = sorted[0];
  const primary = best.length > 6 ? best.slice(0, 6) : best;
  const stem = best.length >= 3 ? best.slice(0, 3) : best;
  return { primary, stem, words };
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

function tokenSimilarity(qWord: string, targetWord: string): number {
  if (targetWord === qWord) return 1;
  if (targetWord.startsWith(qWord)) return 0.92;
  if (targetWord.includes(qWord)) return 0.86;
  const maxLen = Math.max(qWord.length, targetWord.length);
  if (maxLen <= 2) return 0;
  const dist = levenshtein(qWord, targetWord);
  const sim = 1 - dist / maxLen;
  return sim;
}

/**
 * Scores an employee against a user search query.
 * Returns `'exact'` for direct/prefix matches, `'close'` for typo/fuzzy matches, or `null` if unrelated.
 */
export function scoreEmployeeMatch(
  emp: EmployeeRecord,
  rawQuery: string
): EmployeeSearchMatch | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return { employee: emp, matchType: 'filter', score: 1 };
  }

  const nikLower = (emp.nik || '').toLowerCase();
  const nameLower = (emp.name || '').toLowerCase();
  const lineLower = (emp.line || '').toLowerCase();
  const deptLower = (emp.process || '').toLowerCase();
  const emailLower = (emp.email || '').toLowerCase();
  const phoneDigits = (emp.phone || '').replace(/\D/g, '');
  const qDigits = q.replace(/\D/g, '');

  // Direct exact / substring matches
  if (nikLower === q || nameLower === q) {
    return { employee: emp, matchType: 'exact', score: 1.0 };
  }
  if (nikLower.includes(q) || nameLower.startsWith(q)) {
    return { employee: emp, matchType: 'exact', score: 0.96 };
  }
  if (
    nameLower.includes(q) ||
    lineLower.includes(q) ||
    deptLower.includes(q) ||
    emailLower.includes(q) ||
    (qDigits.length >= 4 && phoneDigits.includes(qDigits))
  ) {
    return { employee: emp, matchType: 'exact', score: 0.9 };
  }

  // Word-by-word prefix & Levenshtein fuzzy similarity ("hampir cocok")
  const qWords = normalizeAlphaNum(q)
    .split(/[\s-]+/)
    .filter((w) => w.length >= 2);
  if (qWords.length === 0) return null;

  const targetWords = [
    ...normalizeAlphaNum(emp.name).split(/[\s-]+/),
    ...normalizeAlphaNum(emp.nik).split(/[\s-]+/),
    ...normalizeAlphaNum(emp.line).split(/[\s-]+/),
    ...normalizeAlphaNum(emp.process).split(/[\s-]+/),
  ].filter((w) => w.length >= 2);

  if (targetWords.length === 0) return null;

  let totalScore = 0;
  let allPrefixOrExact = true;

  for (const qw of qWords) {
    let best = 0;
    for (const tw of targetWords) {
      const s = tokenSimilarity(qw, tw);
      if (s > best) best = s;
    }
    if (best < 0.85) allPrefixOrExact = false;
    totalScore += best;
  }

  const avg = totalScore / qWords.length;
  if (allPrefixOrExact && avg >= 0.85) {
    return { employee: emp, matchType: 'exact', score: avg };
  }
  if (avg >= 0.58) {
    return { employee: emp, matchType: 'close', score: avg };
  }
  return null;
}
