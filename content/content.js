(function () {
  const ATTR = 'data-jobfill-touched';
  const MARK = 'data-jobfill-unmapped';

  function getStorage() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['jobfillData'], (r) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(r.jobfillData || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  /**
   * Session storage can be missing in some contexts; never throw — ignore-once is optional.
   */
  function getSessionIgnoreKeys() {
    return new Promise((resolve) => {
      try {
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) {
          resolve(new Set());
          return;
        }
        chrome.storage.session.get(['ignoreOnceQKeys'], (r) => {
          if (chrome.runtime.lastError) {
            resolve(new Set());
            return;
          }
          resolve(new Set((r && r.ignoreOnceQKeys) || []));
        });
      } catch (e) {
        resolve(new Set());
      }
    });
  }

  function setFileFromBase64(el, fileName, mimeType, base64) {
    try {
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: mimeType || 'application/pdf' });
      const file = new File([blob], fileName || 'resume.pdf', { type: mimeType || 'application/pdf' });
      const dt = new DataTransfer();
      dt.items.add(file);
      el.files = dt.files;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) {
      throw e;
    }
  }

  function setNativeValue(el, value) {
    if (el.tagName === 'SELECT') {
      const opt = Array.from(el.options).find(
        (o) => o.text.toLowerCase().includes(String(value).toLowerCase()) || o.value === value
      );
      if (opt) el.value = opt.value;
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const proto =
      el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function textFromAriaRefs(attr) {
    if (!attr || !attr.trim()) return '';
    const ids = attr.trim().split(/\s+/);
    const parts = [];
    for (const id of ids) {
      try {
        const node = document.getElementById(id);
        if (node) parts.push(node.innerText.trim());
      } catch (_) {}
    }
    return parts.filter(Boolean).join(' ').trim();
  }

  function safeCssEscape(id) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(id);
    }
    return id.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  /** Cross shadow-root: parent chain exits shadow into the host element. */
  function parentElementComposed(el) {
    if (!el) return null;
    if (el.parentElement) return el.parentElement;
    const root = el.getRootNode();
    if (root && root instanceof ShadowRoot && root.host) return root.host;
    return null;
  }

  /** Like Element.closest but crosses shadow boundaries (label often in light DOM, input in shadow). */
  function closestComposed(el, selector) {
    let n = el;
    while (n) {
      if (n.nodeType === 1) {
        try {
          if (n.matches(selector)) return n;
        } catch (_) {}
      }
      n = parentElementComposed(n);
    }
    return null;
  }

  /** Placeholders like "Type here…" are not form labels — must not be used for matching. */
  function isGenericPlaceholderText(raw) {
    const t = String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/…/g, '...');
    if (!t || t.length < 3) return true;
    const generic = [
      'type here',
      'type here...',
      'enter',
      'optional',
      'required',
      'select',
      'choose',
      'search',
      'add',
      '...',
      'n/a',
    ];
    if (generic.includes(t)) return true;
    if (/^type\s+here/i.test(t)) return true;
    return false;
  }

  function looksLikeQuestionLabel(t) {
    if (!t || t.length < 4) return false;
    if (isGenericPlaceholderText(t)) return false;
    if (t.length > 400) return false;
    return true;
  }

  /**
   * Ashby / React: question text is often a sibling above the input, not in <label for>.
   */
  function findLabelFromSiblingsAndAncestors(el) {
    let node = el;
    for (let depth = 0; depth < 12 && node; depth++) {
      let sib = node.previousElementSibling;
      for (let step = 0; step < 12 && sib; step++) {
        const t = sib.innerText?.trim();
        if (looksLikeQuestionLabel(t)) return t;
        const inner = sib.querySelector?.(
          'label, [class*="label" i], [class*="Label"], [class*="Question"], p, span[class*="Text"], strong'
        );
        if (inner) {
          const it = inner.innerText?.trim();
          if (looksLikeQuestionLabel(it)) return it;
        }
        sib = sib.previousElementSibling;
      }
      node = parentElementComposed(node);
    }
    return '';
  }

  function findLabelInFieldContainer(el) {
    const selectors = [
      '[class*="field" i]',
      '[class*="Field"]',
      '[class*="form-field" i]',
      '[class*="FormField"]',
      '[class*="form-group" i]',
      '[class*="FormGroup"]',
      '[class*="question" i]',
      '[class*="Input" i]',
      '[class*="Textarea" i]',
      '.form-group',
      '.input-group',
      '[role="group"]',
      'section',
    ];
    for (const sel of selectors) {
      let wrap = null;
      try {
        wrap = closestComposed(el, sel);
      } catch (_) {
        continue;
      }
      if (!wrap) continue;
      const candidates = wrap.querySelectorAll(
        'label, [class*="label" i], [class*="Label"], [class*="title" i], [class*="Question"], h2, h3, h4, legend, p'
      );
      for (const c of candidates) {
        if (el.contains(c) || c.contains(el)) continue;
        const t = c.innerText?.trim();
        if (looksLikeQuestionLabel(t)) return t;
      }
    }
    return '';
  }

  function getQuestionText(el) {
    try {
      const aria = el.getAttribute('aria-label');
      if (aria && aria.trim() && !isGenericPlaceholderText(aria)) return aria.trim();

      const by = textFromAriaRefs(el.getAttribute('aria-labelledby'));
      if (by && looksLikeQuestionLabel(by)) return by;

      if (el.id) {
        try {
          const lab = document.querySelector(`label[for="${safeCssEscape(el.id)}"]`);
          if (lab) {
            const t = lab.innerText.trim();
            if (looksLikeQuestionLabel(t)) return t;
          }
        } catch (_) {}
      }

      const wrap = closestComposed(el, 'label');
      if (wrap) {
        const t = wrap.innerText.trim();
        if (looksLikeQuestionLabel(t)) return t;
      }

      let t = findLabelFromSiblingsAndAncestors(el);
      if (t) return t;

      t = findLabelInFieldContainer(el);
      if (t) return t;

      const wrapRow = closestComposed(
        el,
        '[class*="field"], [class*="Field"], [class*="form-group"], [class*="FormGroup"], .form-group, .input-group, [class*="question"]'
      );
      if (wrapRow) {
        const lab = wrapRow.querySelector(
          'label, [class*="label"], [class*="Label"], [class*="title"], .form-label, h2, h3, h4, legend, p'
        );
        if (lab) {
          const tt = lab.innerText.trim();
          if (looksLikeQuestionLabel(tt)) return tt;
        }
      }

      const prev = el.previousElementSibling;
      if (prev) {
        if (prev.tagName === 'LABEL') {
          const tt = prev.innerText.trim();
          if (looksLikeQuestionLabel(tt)) return tt;
        }
        if (prev.getAttribute('role') === 'heading') {
          const tt = prev.innerText.trim();
          if (looksLikeQuestionLabel(tt)) return tt;
        }
        const tt = prev.innerText?.trim();
        if (looksLikeQuestionLabel(tt)) return tt;
      }

      const fs = closestComposed(el, 'fieldset');
      if (fs) {
        const leg = fs.querySelector('legend');
        if (leg) {
          const legText = leg.innerText.trim();
          const near = closestComposed(el, '.row, [class*="row"], div');
          const innerLab = near?.querySelector('label');
          if (innerLab) return `${legText} ${innerLab.innerText.trim()}`.trim();
          if (legText) return legText;
        }
      }

      const described = textFromAriaRefs(el.getAttribute('aria-describedby'));
      if (described && looksLikeQuestionLabel(described)) return described;

      const shell = closestComposed(
        el,
        '[class*="ashby"], [class*="Ashby"], [class*="Application"], [class*="application"]'
      );
      if (shell) {
        let row = el.parentElement;
        for (let i = 0; i < 6 && row; i++) {
          const labelish = row.querySelector(
            '[class*="label"], [class*="Label"], [class*="Question"], [data-testid*="label"], [data-testid*="question"]'
          );
          if (labelish) {
            const tt = labelish.innerText.trim();
            if (looksLikeQuestionLabel(tt)) return tt;
          }
          row = row.parentElement;
        }
      }

      if (el.placeholder && el.placeholder.trim() && !isGenericPlaceholderText(el.placeholder)) {
        return el.placeholder.trim();
      }

      let walk = el;
      for (let depth = 0; depth < 8; depth++) {
        const p = parentElementComposed(walk);
        if (!p) break;
        const kids = Array.from(p.children);
        const idx = kids.indexOf(walk);
        if (idx > 0) {
          for (let j = idx - 1; j >= Math.max(0, idx - 8); j--) {
            const tt = kids[j].innerText?.trim();
            if (looksLikeQuestionLabel(tt)) return tt;
          }
        }
        walk = p;
      }

      const name = el.name || el.id || '';
      if (name) {
        const human = String(name)
          .replace(/[_\[\].]+/g, ' ')
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .trim();
        if (human) return human;
      }

      return '';
    } catch (e) {
      return '';
    }
  }

  function visible(el) {
    if (!(el instanceof HTMLElement)) return false;
    try {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    } catch (e) {
      return false;
    }
  }

  function pushControlIfEligible(el, list) {
    const t = el.type || el.tagName.toLowerCase();
    if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'image') return;
    if (t === 'file') {
      if (!visible(el)) return;
      list.push(el);
      return;
    }
    if (t === 'radio' || t === 'checkbox' || t === 'password') return;
    if (!visible(el)) return;
    list.push(el);
  }

  function collectControlsFromRoot(root, list) {
    if (!root) return;
    try {
      root.querySelectorAll('input, textarea, select').forEach((el) => pushControlIfEligible(el, list));
      const walk = (el) => {
        if (!el || el.nodeType !== 1) return;
        if (el.shadowRoot) collectControlsFromRoot(el.shadowRoot, list);
        const ch = el.children;
        for (let i = 0; i < ch.length; i++) walk(ch[i]);
      };
      if (root === document) {
        if (document.documentElement) walk(document.documentElement);
      } else {
        const ch = root.children;
        for (let i = 0; i < ch.length; i++) walk(ch[i]);
      }
    } catch (e) {}
  }

  function collectControls() {
    const list = [];
    collectControlsFromRoot(document, list);
    return list;
  }

  function resolveControl(qRaw, profile, sessionIgnoreKeys) {
    if (typeof JobFillCore === 'undefined') {
      return { kind: 'gap', reason: 'unmatched' };
    }

    const q = JobFillCore.cleanLabelText(qRaw);
    const qKey = JobFillCore.normalize(q);

    if (qKey && sessionIgnoreKeys && sessionIgnoreKeys.has(qKey)) {
      return { kind: 'skip' };
    }
    if (JobFillCore.matchesIgnoredLabel(q, profile.alwaysIgnore)) {
      return { kind: 'skip' };
    }

    const fields = JobFillCore.mergeFieldsWithDefaults(profile.fields);
    const customPatterns = profile.customPatterns || [];
    const customRows = JobFillCore.customRowsForMatch(profile);

    const builtin = JobFillCore.resolveFieldKey(q, fields, customPatterns, profile.customEntries);
    if (builtin) {
      if (builtin.kind === 'customEntry') {
        const entry = (profile.customEntries || []).find((e) => e && e.id === builtin.fieldKey);
        const val = entry ? String(entry.value || '').trim() : '';
        if (val) return { kind: 'fill', value: val };
        return { kind: 'gap', reason: 'empty_custom', fieldKey: builtin.fieldKey };
      }
      const fmeta = JobFillCore.BUILTIN_FIELD_META[builtin.fieldKey];
      if (fmeta && fmeta.isFile) {
        const att = profile.attachments && profile.attachments.resume;
        if (att && att.data && att.fileName) {
          return {
            kind: 'fillFile',
            fileName: att.fileName,
            mimeType: att.mimeType || 'application/pdf',
            dataBase64: att.data,
          };
        }
        return { kind: 'gap', reason: 'empty_builtin', fieldKey: builtin.fieldKey };
      }
      const val = fields[builtin.fieldKey];
      if (String(val || '').trim()) {
        return { kind: 'fill', value: String(val) };
      }
      return { kind: 'gap', reason: 'empty_builtin', fieldKey: builtin.fieldKey };
    }

    const ff = JobFillCore.resolveFreeform(q, customRows);
    if (ff && String(ff.value || '').trim()) {
      return { kind: 'fill', value: String(ff.value) };
    }

    return { kind: 'gap', reason: 'unmatched' };
  }

  async function runFill() {
    try {
      if (typeof JobFillCore === 'undefined') {
        return {
          ok: false,
          error: 'JobFill core not loaded. Reload the extension and the page.',
          filled: 0,
          skipped: 0,
          total: 0,
          unknown: [],
        };
      }

      const data = await getStorage();
      if (!data?.profiles) {
        return {
          ok: false,
          error: 'No profile data. Open JobFill → Full desk once to initialize.',
          filled: 0,
          skipped: 0,
          total: 0,
          unknown: [],
        };
      }

      const profile = data.profiles[data.activeProfileId] || data.profiles.default;
      if (!profile) {
        return {
          ok: false,
          error: 'Active profile missing. Open the desk and pick a profile.',
          filled: 0,
          skipped: 0,
          total: 0,
          unknown: [],
        };
      }

      const sessionKeys = await getSessionIgnoreKeys();
      if (!Array.isArray(profile.alwaysIgnore)) profile.alwaysIgnore = [];

      let filled = 0;
      let skipped = 0;
      const unknown = [];
      const controls = collectControls();

      for (const el of controls) {
        const qRaw = getQuestionText(el);
        const q = JobFillCore.cleanLabelText(qRaw);
        const res = resolveControl(qRaw, profile, sessionKeys);

        if (res.kind === 'skip') {
          skipped++;
          continue;
        }

        if (res.kind === 'fillFile') {
          try {
            setFileFromBase64(el, res.fileName, res.mimeType, res.dataBase64);
            el.setAttribute(ATTR, '1');
            filled++;
          } catch (e) {
            const qKey = JobFillCore.normalize(q) || q || 'field';
            unknown.push({
              qKey,
              question: q || '(no label)',
              reason: 'error',
              tag: el.tagName,
              type: el.type || '',
              error: String(e),
            });
          }
          continue;
        }

        if (res.kind === 'fill') {
          try {
            setNativeValue(el, res.value);
            el.setAttribute(ATTR, '1');
            filled++;
          } catch (e) {
            const qKey = JobFillCore.normalize(q) || q || 'field';
            unknown.push({
              qKey,
              question: q || '(no label)',
              reason: 'error',
              tag: el.tagName,
              type: el.type || '',
              error: String(e),
            });
          }
          continue;
        }

        if (res.kind === 'gap') {
          let displayQ = q;
          if (!displayQ && res.reason === 'empty_builtin' && res.fieldKey) {
            displayQ = JobFillCore.BUILTIN_FIELD_META[res.fieldKey]?.label || res.fieldKey;
          }
          if (!displayQ && res.reason === 'empty_custom' && res.fieldKey) {
            const ce = (profile.customEntries || []).find((e) => e && e.id === res.fieldKey);
            displayQ = ce?.title || res.fieldKey;
          }
          if (!displayQ && res.reason === 'unmatched') continue;
          if (!displayQ) continue;
          const qKey = JobFillCore.normalize(displayQ) || res.fieldKey || 'field';
          unknown.push({
            qKey,
            question: displayQ,
            reason: res.reason,
            fieldKey: res.fieldKey,
            tag: el.tagName,
            type: el.type || '',
          });
        }
      }

      return {
        ok: true,
        filled,
        skipped,
        total: controls.length,
        unknown,
        profileName: profile.name,
      };
    } catch (e) {
      console.error('[JobFill] runFill', e);
      return {
        ok: false,
        error: String(e && e.message ? e.message : e),
        filled: 0,
        skipped: 0,
        total: 0,
        unknown: [],
      };
    }
  }

  async function runScan() {
    try {
      if (typeof JobFillCore === 'undefined') {
        return {
          ok: false,
          error: 'JobFill core not loaded. Reload the extension and the page.',
          unknown: [],
          mappedEmpty: [],
        };
      }

      const data = await getStorage();
      const profile = data?.profiles?.[data.activeProfileId] || data?.profiles?.default;
      if (!profile) {
        return {
          ok: false,
          error: 'No profile data. Open the desk once to initialize.',
          unknown: [],
          mappedEmpty: [],
        };
      }

      if (!Array.isArray(profile.alwaysIgnore)) profile.alwaysIgnore = [];

      const sessionKeys = await getSessionIgnoreKeys();
      const unknown = [];
      const mappedEmpty = [];

      for (const el of collectControls()) {
        const qRaw = getQuestionText(el);
        const q = JobFillCore.cleanLabelText(qRaw);
        const res = resolveControl(qRaw, profile, sessionKeys);

        if (res.kind === 'skip' || res.kind === 'fill') continue;

        if (
          res.kind === 'gap' &&
          (res.reason === 'empty_builtin' || res.reason === 'empty_custom') &&
          res.fieldKey
        ) {
          const qKey = JobFillCore.normalize(q) || res.fieldKey;
          const ce =
            res.reason === 'empty_custom'
              ? (profile.customEntries || []).find((e) => e && e.id === res.fieldKey)
              : null;
          mappedEmpty.push({
            question: q || JobFillCore.BUILTIN_FIELD_META[res.fieldKey]?.label || ce?.title || res.fieldKey,
            fieldKey: res.fieldKey,
            tag: el.tagName,
            qKey,
            reason: res.reason === 'empty_custom' ? 'empty_custom' : 'empty_builtin',
          });
          continue;
        }

        if (res.kind === 'gap' && res.reason === 'unmatched' && q) {
          const qKey = JobFillCore.normalize(q) || q;
          unknown.push({ question: q, tag: el.tagName, qKey });
        }
      }

      return { ok: true, unknown, mappedEmpty };
    } catch (e) {
      console.error('[JobFill] runScan', e);
      return {
        ok: false,
        error: String(e && e.message ? e.message : e),
        unknown: [],
        mappedEmpty: [],
      };
    }
  }

  async function toggleHighlight(on) {
    try {
      document.querySelectorAll(`[${MARK}]`).forEach((el) => el.removeAttribute(MARK));
      if (!on) return;

      if (typeof JobFillCore === 'undefined') return;

      const data = await getStorage();
      const profile = data?.profiles?.[data.activeProfileId] || data?.profiles?.default;
      if (!profile) return;

      if (!Array.isArray(profile.alwaysIgnore)) profile.alwaysIgnore = [];
      const sessionKeys = await getSessionIgnoreKeys();

      for (const el of collectControls()) {
        const qRaw = getQuestionText(el);
        const res = resolveControl(qRaw, profile, sessionKeys);
        if (res.kind === 'fill' || res.kind === 'skip') continue;
        el.setAttribute(MARK, '1');
      }
    } catch (e) {
      console.error('[JobFill] toggleHighlight', e);
    }
  }

  function safeSend(sendResponse, payload) {
    try {
      sendResponse(payload);
    } catch (e) {}
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'JOBFILL_FILL') {
      runFill()
        .then((r) => safeSend(sendResponse, r))
        .catch((e) =>
          safeSend(sendResponse, {
            ok: false,
            error: String(e && e.message ? e.message : e),
            filled: 0,
            skipped: 0,
            total: 0,
            unknown: [],
          })
        );
      return true;
    }
    if (msg.type === 'JOBFILL_SCAN') {
      runScan()
        .then((r) => safeSend(sendResponse, r))
        .catch((e) =>
          safeSend(sendResponse, {
            ok: false,
            error: String(e && e.message ? e.message : e),
            unknown: [],
            mappedEmpty: [],
          })
        );
      return true;
    }
    if (msg.type === 'JOBFILL_HIGHLIGHT') {
      toggleHighlight(msg.on)
        .then(() => safeSend(sendResponse, { ok: true }))
        .catch((e) => safeSend(sendResponse, { ok: false, error: String(e && e.message ? e.message : e) }));
      return true;
    }
    return false;
  });
})();
