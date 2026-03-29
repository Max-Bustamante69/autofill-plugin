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
    country: {
      label: 'Country',
      synonyms: ['país', 'nation', 'where are you located', 'where are you based', 'your location', 'current location'],
    },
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
    resumeCv: {
      label: 'Resume / CV',
      isFile: true,
      synonyms: [
        'resume',
        'cv',
        'curriculum vitae',
        'upload resume',
        'upload your resume',
        'upload cv',
        'attach resume',
        'attach your cv',
        'c v',
      ],
    },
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
    if (p.length >= 10 && normalizedQuestion.length >= 10 && p.includes(normalizedQuestion)) {
      return 78;
    }
    if (p.length >= 8 && normalizedQuestion.length >= 8) {
      const shorter = p.length <= normalizedQuestion.length ? p : normalizedQuestion;
      const longer = p.length > normalizedQuestion.length ? p : normalizedQuestion;
      if (shorter.length >= 8 && longer.startsWith(shorter)) {
        return 72;
      }
    }
    const words = p.split(' ').filter(Boolean);
    let hits = 0;
    for (const w of words) {
      if (w.length > 2 && normalizedQuestion.includes(w)) hits++;
    }
    if (words.length && hits === words.length) return 65;
    if (hits >= 2 && words.length >= 2) return 50 + hits * 5;
    if (words.length >= 3 && hits >= Math.ceil(words.length * 0.6)) {
      return 48;
    }
    return 0;
  }

  /**
   * @param {string} questionText - label / placeholder / aria
   * @param {Record<string, string>} fields - fieldKey -> value
   * @param {Array<{fieldKey: string, patterns: string[]}>} customPatterns
   * @param {Array<{ id: string, title?: string, patterns?: string[], value?: string }>} customEntries
   * @returns {{ fieldKey: string, score: number, kind: 'field' | 'customEntry' } | null}
   */
  function resolveFieldKey(questionText, fields, customPatterns, customEntries) {
    const q = normalize(cleanLabelText(questionText));
    if (!q) return null;

    let best = null;

    const tryPatterns = (fieldKey, patterns, kind) => {
      for (const pat of patterns) {
        let s = scoreMatch(q, pat);
        if (
          fieldKey === 'country' &&
          (q.includes('located') || q.includes('where are you') || q.includes('where are') || q.includes('based'))
        ) {
          s += 10;
        }
        if (s > 0 && (!best || s > best.score)) {
          best = { fieldKey, score: s, kind };
        }
      }
    };

    for (const [fieldKey, meta] of Object.entries(BUILTIN_FIELD_META)) {
      if (meta.isFile) {
        const patterns = [meta.label, ...(meta.synonyms || [])];
        tryPatterns(fieldKey, patterns, 'field');
        continue;
      }
      if (!(fieldKey in fields)) continue;
      const patterns = [meta.label, ...(meta.synonyms || [])];
      tryPatterns(fieldKey, patterns, 'field');
    }

    const entries = Array.isArray(customEntries) ? customEntries : [];

    if (Array.isArray(customPatterns)) {
      for (const row of customPatterns) {
        if (!row.fieldKey) continue;
        const rowPats = Array.isArray(row.patterns) ? row.patterns : [];
        const rowMeta = BUILTIN_FIELD_META[row.fieldKey];
        if (row.fieldKey in fields || rowMeta?.isFile) {
          tryPatterns(row.fieldKey, rowPats, 'field');
          continue;
        }
        const entry = entries.find((e) => e && e.id === row.fieldKey);
        if (!entry) continue;
        const merged = [
          ...rowPats,
          ...(Array.isArray(entry.patterns) ? entry.patterns : []),
          entry.title || '',
        ].filter(Boolean);
        tryPatterns(row.fieldKey, merged, 'customEntry');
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
      const pats = [...(Array.isArray(e.patterns) ? e.patterns : [])];
      if (e.title && String(e.title).trim()) {
        pats.push(String(e.title).trim());
      }
      out.push({ patterns: [...new Set(pats)], value: e.value });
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

  /** Built-in label/synonym already matches this field — extra mapping phrase is useless. */
  function patternIsRedundantForBuiltinField(fieldKey, pattern) {
    const meta = BUILTIN_FIELD_META[fieldKey];
    if (!meta || meta.isFile) return false;
    const p = normalize(cleanLabelText(pattern));
    if (!p) return true;
    const seeds = [normalize(cleanLabelText(meta.label)), ...(meta.synonyms || []).map((s) => normalize(cleanLabelText(s)))];
    return seeds.some((s) => s && p === s);
  }

  function filterNonRedundantPatterns(fieldKey, patterns) {
    return (Array.isArray(patterns) ? patterns : []).filter((p) => !patternIsRedundantForBuiltinField(fieldKey, p));
  }

  /** Merge a label into customPatterns for an existing profile field (case-agnostic matching on save). */
  function mergeMappingPattern(customPatterns, fieldKey, questionText) {
    let pats = patternsFromQuestion(questionText).filter((p) => !patternIsRedundantForBuiltinField(fieldKey, p));
    if (!pats.length) return Array.isArray(customPatterns) ? customPatterns.slice() : [];
    const list = Array.isArray(customPatterns) ? customPatterns.slice() : [];
    let row = list.find((r) => r.fieldKey === fieldKey);
    if (row) {
      const merged = filterNonRedundantPatterns(fieldKey, [...new Set([...(row.patterns || []), ...pats])]);
      if (!merged.length) {
        const idx = list.findIndex((r) => r.fieldKey === fieldKey);
        if (idx >= 0) list.splice(idx, 1);
      } else {
        row.patterns = merged;
      }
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
    for (const key of Object.keys(BUILTIN_FIELD_META)) {
      if (BUILTIN_FIELD_META[key].isFile) continue;
      o[key] = '';
    }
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
    patternIsRedundantForBuiltinField,
    filterNonRedundantPatterns,
    addAlwaysIgnoreEntry,
    patternsFromQuestion,
    upsertFreeform,
    defaultFields,
    mergeFieldsWithDefaults,
  };
})(typeof self !== 'undefined' ? self : globalThis);
