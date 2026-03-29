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

  function getQuestionText(el) {
    try {
      const aria = el.getAttribute('aria-label');
      if (aria && aria.trim()) return aria.trim();

      const by = textFromAriaRefs(el.getAttribute('aria-labelledby'));
      if (by) return by;

      if (el.id) {
        try {
          const lab = document.querySelector(`label[for="${safeCssEscape(el.id)}"]`);
          if (lab) return lab.innerText.trim();
        } catch (_) {}
      }

      const wrap = el.closest('label');
      if (wrap) return wrap.innerText.trim();

      const wrapRow = el.closest(
        '[class*="field"], [class*="Field"], [class*="form-group"], [class*="FormGroup"], .form-group, .input-group, [class*="question"]'
      );
      if (wrapRow) {
        const lab = wrapRow.querySelector(
          'label, [class*="label"], [class*="Label"], [class*="title"], .form-label, h2, h3, h4, legend'
        );
        if (lab) {
          const t = lab.innerText.trim();
          if (t) return t;
        }
      }

      if (el.placeholder && el.placeholder.trim()) return el.placeholder.trim();

      const prev = el.previousElementSibling;
      if (prev && prev.tagName === 'LABEL') return prev.innerText.trim();
      if (prev && prev.getAttribute('role') === 'heading') return prev.innerText.trim();

      const fs = el.closest('fieldset');
      if (fs) {
        const leg = fs.querySelector('legend');
        if (leg) {
          const legText = leg.innerText.trim();
          const near = el.closest('.row, [class*="row"], div');
          const innerLab = near?.querySelector('label');
          if (innerLab) return `${legText} ${innerLab.innerText.trim()}`.trim();
          if (legText) return legText;
        }
      }

      const described = textFromAriaRefs(el.getAttribute('aria-describedby'));
      if (described) return described;

      const shell = el.closest('[class*="ashby"], [class*="Ashby"], [class*="Application"], [class*="application"]');
      if (shell) {
        const row = el.closest('div');
        if (row) {
          const labelish = row.querySelector(
            '[class*="label"], [class*="Label"], [class*="Question"], [data-testid*="label"], [data-testid*="question"]'
          );
          if (labelish) {
            const t = labelish.innerText.trim();
            if (t && t.length < 400) return t;
          }
        }
      }

      let p = el.parentElement;
      for (let depth = 0; depth < 5 && p; depth++) {
        const kids = Array.from(p.children);
        const idx = kids.indexOf(el);
        if (idx > 0) {
          for (let j = idx - 1; j >= Math.max(0, idx - 4); j--) {
            const t = kids[j].innerText?.trim();
            if (t && t.length > 0 && t.length < 280) return t;
          }
        }
        p = p.parentElement;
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

  function collectControls() {
    const list = [];
    try {
      document.querySelectorAll('input, textarea, select').forEach((el) => {
        const t = el.type || el.tagName.toLowerCase();
        if (t === 'hidden' || t === 'submit' || t === 'button' || t === 'file' || t === 'image') return;
        if (t === 'radio' || t === 'checkbox' || t === 'password') return;
        if (!visible(el)) return;
        list.push(el);
      });
    } catch (e) {}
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

    const builtin = JobFillCore.resolveFieldKey(q, fields, customPatterns);
    if (builtin) {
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

  function dedupePending(rows) {
    const map = new Map();
    for (const row of rows) {
      const k = row.qKey;
      if (!k) continue;
      if (!map.has(k)) map.set(k, row);
    }
    return Array.from(map.values());
  }

  function persistPending(source, items, url) {
    try {
      const list = dedupePending(items);
      chrome.storage.local.set({
        jobfillPendingUnknown: {
          source,
          at: Date.now(),
          url: url || location.href,
          items: list,
        },
      });
    } catch (e) {}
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

      persistPending(
        'fill',
        unknown.map((u) => ({
          qKey: u.qKey,
          question: u.question,
          reason: u.reason,
          fieldKey: u.fieldKey,
          tag: u.tag,
        })),
        location.href
      );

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

        if (res.kind === 'gap' && res.reason === 'empty_builtin' && res.fieldKey) {
          const qKey = JobFillCore.normalize(q) || res.fieldKey;
          mappedEmpty.push({
            question: q || JobFillCore.BUILTIN_FIELD_META[res.fieldKey]?.label,
            fieldKey: res.fieldKey,
            tag: el.tagName,
            qKey,
          });
          continue;
        }

        if (res.kind === 'gap' && res.reason === 'unmatched' && q) {
          const qKey = JobFillCore.normalize(q) || q;
          unknown.push({ question: q, tag: el.tagName, qKey });
        }
      }

      const pendingItems = [];
      for (const u of unknown) {
        pendingItems.push({
          qKey: u.qKey,
          question: u.question,
          reason: 'unmatched',
          tag: u.tag,
        });
      }
      for (const u of mappedEmpty) {
        pendingItems.push({
          qKey: u.qKey,
          question: u.question,
          reason: 'empty_builtin',
          fieldKey: u.fieldKey,
          tag: u.tag,
        });
      }

      persistPending('scan', pendingItems, location.href);

      try {
        chrome.storage.local.set({
          jobfillLastScan: { unknown, mappedEmpty, url: location.href, at: Date.now() },
        });
      } catch (e) {}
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
