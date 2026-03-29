/**
 * Shared matching + defaults (content script + service worker via importScripts).
 */
(function (global) {
  const BUILTIN_FIELD_META = {
    fullName: { label: 'Full name', synonyms: ['full name', 'your name', 'name', 'legal name', 'nombre completo', 'applicant name'] },
    firstName: { label: 'First name', synonyms: ['first name', 'given name', 'nombre', 'forename'] },
    lastName: { label: 'Last name', synonyms: ['last name', 'surname', 'family name', 'apellido'] },
    email: { label: 'Email', synonyms: ['e-mail', 'correo', 'email address'] },
    mobile: { label: 'Mobile', synonyms: ['mobile', 'cell', 'celular', 'mobile number', 'cell phone'] },
    phone: { label: 'Phone', synonyms: ['telephone', 'tel', 'phone number', 'work phone'] },
    street: { label: 'Street address', synonyms: ['street', 'address line', 'direccion', 'address'] },
    zipCode: { label: 'Zip / postal code', synonyms: ['zip', 'postal', 'post code', 'zip code', 'codigo postal'] },
    stateProvince: { label: 'State / province', synonyms: ['state', 'province', 'region', 'estado'] },
    city: { label: 'City', synonyms: ['town', 'location city', 'ciudad'] },
    country: { label: 'Country', synonyms: ['país', 'nation'] },
    linkedin: { label: 'LinkedIn', synonyms: ['linkedin url', 'linkedin profile', 'linkedin.com'] },
    facebook: { label: 'Facebook', synonyms: ['facebook url', 'fb'] },
    twitter: { label: 'Twitter / X', synonyms: ['twitter', 'x.com', 'twitter handle'] },
    github: { label: 'GitHub', synonyms: ['github url', 'github profile', 'github.com'] },
    portfolio: { label: 'Portfolio', synonyms: ['website', 'personal site', 'url', 'porfolio', 'sitio web'] },
    workAuthorization: { label: 'Work authorization', synonyms: ['authorized to work', 'work eligibility', 'visa', 'sponsorship', 'legally authorized'] },
    salaryExpectation: { label: 'Salary expectation', synonyms: ['compensation', 'expected salary', 'salary range', 'remuneración'] },
    relocation: { label: 'Relocation', synonyms: ['willing to relocate', 'open to relocation', 'mudanza'] },
    jobTitle: { label: 'Current job title', synonyms: ['job title', 'current job title', 'position title', 'your title', 'current position'] },
    skillSet: { label: 'Skill set', synonyms: ['skill set', 'skills', 'competencies', 'technologies', 'tech stack'] },
    yearsExperience: { label: 'Years of experience', synonyms: ['yoe', 'experience', 'años de experiencia'] },
    education: { label: 'Education', synonyms: ['degree', 'university', 'school', 'educación'] },
    coverLetterShort: { label: 'Cover letter (short)', synonyms: ['why this company', 'motivation', 'tell us about'] },
  };

  function normalize(text) {
    if (!text || typeof text !== 'string') return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** Strip noise from raw labels (asterisks, “required”) — matching is case-agnostic via normalize(). */
  function cleanLabelText(text) {
    return String(text || '')
      .replace(/\*+/g, ' ')
      .replace(/\s*\(required\)\s*$/i, '')
      .replace(/\s*\(optional\)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scoreMatch(normalizedQuestion, pattern) {
    const p = normalize(cleanLabelText(pattern));
    if (!p) return 0;
    if (normalizedQuestion === p) return 100;
    if (normalizedQuestion.includes(p)) return 80 + Math.min(15, Math.floor(p.length / 4));
    const words = p.split(' ').filter(Boolean);
    let hits = 0;
    for (const w of words) {
      if (w.length > 2 && normalizedQuestion.includes(w)) hits++;
    }
    if (words.length && hits === words.length) return 65;
    if (hits >= 2 && words.length >= 2) return 50 + hits * 5;
    return 0;
  }

  /**
   * @param {string} questionText - label / placeholder / aria
   * @param {Record<string, string>} fields - fieldKey -> value
   * @param {Array<{fieldKey: string, patterns: string[]}>} customPatterns
   * @returns {{ fieldKey: string, score: number } | null}
   */
  function resolveFieldKey(questionText, fields, customPatterns) {
    const q = normalize(cleanLabelText(questionText));
    if (!q) return null;

    let best = null;

    const tryPatterns = (fieldKey, patterns) => {
      for (const pat of patterns) {
        const s = scoreMatch(q, pat);
        if (s > 0 && (!best || s > best.score)) {
          best = { fieldKey, score: s };
        }
      }
    };

    for (const [fieldKey, meta] of Object.entries(BUILTIN_FIELD_META)) {
      if (!(fieldKey in fields)) continue;
      const patterns = [meta.label, ...(meta.synonyms || [])];
      tryPatterns(fieldKey, patterns);
    }

    if (Array.isArray(customPatterns)) {
      for (const row of customPatterns) {
        if (!row.fieldKey || !(row.fieldKey in fields)) continue;
        const patterns = Array.isArray(row.patterns) ? row.patterns : [];
        tryPatterns(row.fieldKey, patterns);
      }
    }

    if (best && best.score >= 45) return best;
    return null;
  }

  /**
   * User-taught label → answer (no builtin field key).
   * @param {Array<{ patterns: string[], value: string }>} rows
   */
  function resolveFreeform(questionText, rows) {
    const q = normalize(cleanLabelText(questionText));
    if (!q) return null;
    let best = null;
    for (const row of rows || []) {
      const patterns = Array.isArray(row.patterns) ? row.patterns : [];
      for (const pat of patterns) {
        const s = scoreMatch(q, pat);
        if (s > 0 && (!best || s > best.score)) {
          best = { value: row.value, score: s };
        }
      }
    }
    if (best && best.score >= 45) return best;
    return null;
  }

  /** Merge customEntries + legacy freeformMappings into rows for matching. */
  function customRowsForMatch(profile) {
    const out = [];
    for (const e of profile.customEntries || []) {
      if (!e) continue;
      out.push({ patterns: Array.isArray(e.patterns) ? e.patterns : [], value: e.value });
    }
    for (const row of profile.freeformMappings || []) {
      out.push({ patterns: row.patterns || [], value: row.value });
    }
    return out;
  }

  function newCustomEntryId() {
    return 'ce_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);
  }

  /**
   * Upsert by primary pattern from question; sets title for UI.
   * @returns {Array} new customEntries
   */
  function upsertCustomEntry(customEntries, questionText, value, titleHint) {
    const list = Array.isArray(customEntries) ? customEntries.slice() : [];
    const patterns = patternsFromQuestion(questionText);
    const key = patterns[0] || normalize(cleanLabelText(questionText));
    const idx = list.findIndex((e) => {
      const fp = e.patterns && e.patterns[0] ? normalize(e.patterns[0]) : '';
      return fp && key && fp === key;
    });
    const title =
      titleHint ||
      cleanLabelText(questionText) ||
      (patterns[0] ? patterns[0].replace(/\b\w/g, (c) => c.toUpperCase()) : 'Custom answer');
    const entry = {
      id: idx >= 0 ? list[idx].id : newCustomEntryId(),
      title: String(title).slice(0, 120),
      value: String(value || ''),
      patterns: [...new Set(patterns)],
    };
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    return list;
  }

  function removeCustomEntryById(customEntries, id) {
    return (Array.isArray(customEntries) ? customEntries : []).filter((e) => e && e.id !== id);
  }

  function matchesIgnoredLabel(questionText, alwaysIgnore) {
    const q = normalize(cleanLabelText(questionText));
    if (!q) return false;
    for (const row of alwaysIgnore || []) {
      const patterns = Array.isArray(row.patterns) ? row.patterns : [];
      for (const pat of patterns) {
        if (scoreMatch(q, pat) >= 45) return true;
      }
    }
    return false;
  }

  /** Merge a label into customPatterns for an existing profile field (case-agnostic matching on save). */
  function mergeMappingPattern(customPatterns, fieldKey, questionText) {
    const pats = patternsFromQuestion(questionText);
    const list = Array.isArray(customPatterns) ? customPatterns.slice() : [];
    let row = list.find((r) => r.fieldKey === fieldKey);
    if (row) {
      const merged = [...new Set([...(row.patterns || []), ...pats])];
      row.patterns = merged;
    } else {
      list.push({ fieldKey, patterns: pats });
    }
    return list;
  }

  function addAlwaysIgnoreEntry(alwaysIgnore, questionText) {
    const list = Array.isArray(alwaysIgnore) ? alwaysIgnore.slice() : [];
    list.push({ patterns: patternsFromQuestion(questionText) });
    return list;
  }

  /** Build patterns from a detected label for storage. */
  function patternsFromQuestion(questionText) {
    const raw = cleanLabelText(String(questionText || ''));
    const n = normalize(raw);
    const out = new Set();
    if (n) out.add(n);
    if (raw) {
      const compact = raw.replace(/\s+/g, ' ').trim();
      if (compact && normalize(compact) !== n) out.add(normalize(compact));
    }
    const words = n.split(' ').filter((w) => w.length > 2);
    if (words.length >= 1 && words.length <= 4) out.add(words.join(' '));
    return Array.from(out).filter(Boolean);
  }

  /**
   * Upsert freeform row: merge by normalized first pattern.
   * @returns {Array} new freeformMappings
   */
  function upsertFreeform(freeformMappings, questionText, value, extraPatterns) {
    const list = Array.isArray(freeformMappings) ? freeformMappings.slice() : [];
    const patterns = patternsFromQuestion(questionText);
    (extraPatterns || []).forEach((p) => {
      const x = normalize(String(p));
      if (x) patterns.push(x);
    });
    const key = patterns[0] || normalize(questionText);
    let idx = list.findIndex((row) => {
      const fp = (row.patterns && row.patterns[0]) ? normalize(row.patterns[0]) : '';
      return fp && fp === key;
    });
    const entry = { patterns: [...new Set(patterns)], value: String(value || '') };
    if (idx >= 0) list[idx] = entry;
    else list.push(entry);
    return list;
  }

  function defaultFields() {
    const o = {};
    for (const key of Object.keys(BUILTIN_FIELD_META)) o[key] = '';
    return o;
  }

  /** Merge saved answers with any new builtin keys (safe after updates). */
  function mergeFieldsWithDefaults(fields) {
    return { ...defaultFields(), ...(fields || {}) };
  }

  global.JobFillCore = {
    BUILTIN_FIELD_META,
    normalize,
    cleanLabelText,
    resolveFieldKey,
    resolveFreeform,
    customRowsForMatch,
    newCustomEntryId,
    upsertCustomEntry,
    removeCustomEntryById,
    matchesIgnoredLabel,
    mergeMappingPattern,
    addAlwaysIgnoreEntry,
    patternsFromQuestion,
    upsertFreeform,
    defaultFields,
    mergeFieldsWithDefaults,
  };
})(typeof self !== 'undefined' ? self : globalThis);
