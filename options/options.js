(function () {
  const meta = JobFillCore.BUILTIN_FIELD_META;

  const els = {
    nav: document.getElementById('nav'),
    panelTitle: document.getElementById('panelTitle'),
    panelDesc: document.getElementById('panelDesc'),
    activeProfile: document.getElementById('activeProfile'),
    saveBtn: document.getElementById('saveBtn'),
    fieldsGrid: document.getElementById('fieldsGrid'),
    newCustomTitle: document.getElementById('newCustomTitle'),
    newCustomPhrases: document.getElementById('newCustomPhrases'),
    newCustomValue: document.getElementById('newCustomValue'),
    addCustomEntryBtn: document.getElementById('addCustomEntryBtn'),
    profileList: document.getElementById('profileList'),
    newProfileName: document.getElementById('newProfileName'),
    addProfileBtn: document.getElementById('addProfileBtn'),
    mapFieldKey: document.getElementById('mapFieldKey'),
    mapPatterns: document.getElementById('mapPatterns'),
    addMappingBtn: document.getElementById('addMappingBtn'),
    mappingTable: document.querySelector('#mappingTable tbody'),
    discoverMeta: document.getElementById('discoverMeta'),
    discoverActions: document.getElementById('discoverActions'),
    discoverSaveBtn: document.getElementById('discoverSaveBtn'),
    discoverList: document.getElementById('discoverList'),
    ignoreTable: document.querySelector('#ignoreTable tbody'),
    exportBtn: document.getElementById('exportBtn'),
    importFile: document.getElementById('importFile'),
    importDropzone: document.getElementById('importDropzone'),
    importStatus: document.getElementById('importStatus'),
    toast: document.getElementById('toast'),
  };

  const panelCopy = {
    desk: {
      title: 'Your answers',
      desc: 'Builtin fields plus any custom answers you teach or add — all stored in this profile.',
    },
    profiles: {
      title: 'Profiles',
      desc: 'Create variants for different roles. Switch the active profile from here or the popup.',
    },
    mappings: {
      title: 'Phrase mappings',
      desc: 'Teach JobFill how odd labels map to your saved answers.',
    },
    discover: {
      title: 'Discover',
      desc: 'Teach unknown labels from your last scan — answers are saved to this profile.',
    },
    vault: {
      title: 'Import & export',
      desc: 'Back up and restore your data as a local JSON file — safe for GitHub if the file stays private.',
    },
  };

  let jobfillData = null;
  let discoverRows = [];

  function migrateJobfillData(data) {
    if (!data?.profiles) return data;
    const next = JSON.parse(JSON.stringify(data));
    for (const id of Object.keys(next.profiles)) {
      const p = next.profiles[id];
      p.fields = JobFillCore.mergeFieldsWithDefaults(p.fields);
      for (const fk of Object.keys(p.fields || {})) {
        if (JobFillCore.BUILTIN_FIELD_META[fk]?.isFile) delete p.fields[fk];
      }
      if (!Array.isArray(p.customPatterns)) p.customPatterns = [];
      if (!Array.isArray(p.freeformMappings)) p.freeformMappings = [];
      if (!Array.isArray(p.alwaysIgnore)) p.alwaysIgnore = [];
      if (!Array.isArray(p.customEntries)) p.customEntries = [];
      if (!p.attachments || typeof p.attachments !== 'object') p.attachments = {};

      p.customPatterns = (p.customPatterns || [])
        .map((row) => {
          if (!row || !row.fieldKey) return row;
          const pats = JobFillCore.filterNonRedundantPatterns(row.fieldKey, row.patterns || []);
          return { ...row, patterns: pats };
        })
        .filter((row) => row && row.patterns && row.patterns.length);

      if (p.freeformMappings && p.freeformMappings.length) {
        for (const row of p.freeformMappings) {
          const pats = row.patterns || [];
          const key = pats[0] ? JobFillCore.normalize(pats[0]) : '';
          const dup = p.customEntries.some(
            (e) => e.patterns && e.patterns[0] && JobFillCore.normalize(e.patterns[0]) === key && key
          );
          if (!dup && pats.length) {
            p.customEntries.push({
              id: JobFillCore.newCustomEntryId(),
              title: String(pats[0]).slice(0, 120),
              value: row.value || '',
              patterns: pats,
            });
          }
        }
        p.freeformMappings = [];
      }
    }
    return next;
  }

  function sessionGetKeysOpt(cb) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) {
        cb(new Set());
        return;
      }
      chrome.storage.session.get(['ignoreOnceQKeys'], (sess) => {
        if (chrome.runtime.lastError) {
          cb(new Set());
          return;
        }
        cb(new Set((sess && sess.ignoreOnceQKeys) || []));
      });
    } catch (e) {
      cb(new Set());
    }
  }

  function sessionSetKeysOpt(arr, done) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) {
        if (done) done();
        return;
      }
      chrome.storage.session.set({ ignoreOnceQKeys: arr }, () => {
        if (done) done();
      });
    } catch (e) {
      if (done) done();
    }
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => els.toast.classList.remove('is-visible'), 2600);
  }

  function loadState(cb) {
    chrome.storage.local.get(['jobfillData'], (r) => {
      jobfillData = r.jobfillData;
      if (!jobfillData) {
        jobfillData = {
          version: 1,
          activeProfileId: 'default',
          profiles: {
            default: {
              name: 'Default',
              fields: JobFillCore.defaultFields(),
              attachments: {},
              customPatterns: [],
              freeformMappings: [],
              customEntries: [],
              alwaysIgnore: [],
            },
          },
        };
        chrome.storage.local.set({ jobfillData });
      } else {
        jobfillData = migrateJobfillData(jobfillData);
        chrome.storage.local.set({ jobfillData });
      }
      cb();
    });
  }

  function persist() {
    chrome.storage.local.set({ jobfillData }, () => showToast('Saved'));
  }

  function activeProfile() {
    const id = jobfillData.activeProfileId;
    return jobfillData.profiles[id] || jobfillData.profiles.default;
  }

  function renderFields() {
    const profile = activeProfile();
    const fields = profile.fields || {};
    if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
    els.fieldsGrid.innerHTML = '';

    if (!profile.attachments || typeof profile.attachments !== 'object') profile.attachments = {};

    for (const [key, m] of Object.entries(meta)) {
      if (m.isFile) {
        const att = profile.attachments.resume;
        const card = document.createElement('div');
        card.className = 'field-card field-card-file';
        card.innerHTML = `
          <label class="field-label" for="resume-cv-file">${escapeHtml(m.label)}</label>
          <div class="field-key">${escapeHtml(key)}</div>
          <p class="card-lead small">One file per profile. Used when a form asks for a résumé/CV upload. Max 5 MB.</p>
          <input type="file" id="resume-cv-file" class="input" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
          <div class="file-inline">
            <span class="file-name-label" id="resumeFileNameLabel">${att?.fileName ? escapeHtml(att.fileName) : 'No file saved'}</span>
            <button type="button" class="btn ghost" id="btnClearResume" ${att?.fileName ? '' : 'hidden'}>Clear</button>
          </div>
        `;
        els.fieldsGrid.appendChild(card);
        const fin = card.querySelector('#resume-cv-file');
        const nameEl = card.querySelector('#resumeFileNameLabel');
        const clearBtn = card.querySelector('#btnClearResume');
        fin.addEventListener('change', (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          if (f.size > 5 * 1024 * 1024) {
            showToast('File too large (max 5 MB).');
            e.target.value = '';
            return;
          }
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            const i = dataUrl.indexOf('base64,');
            const b64 = i >= 0 ? dataUrl.slice(i + 7) : '';
            profile.attachments.resume = {
              fileName: f.name,
              mimeType: f.type || 'application/pdf',
              data: b64,
            };
            nameEl.textContent = f.name;
            clearBtn.hidden = false;
            persist();
            showToast('Résumé saved to this profile');
          };
          reader.readAsDataURL(f);
        });
        clearBtn.addEventListener('click', () => {
          profile.attachments.resume = null;
          fin.value = '';
          nameEl.textContent = 'No file saved';
          clearBtn.hidden = true;
          persist();
          showToast('Résumé cleared');
        });
        continue;
      }
      const val = fields[key] ?? '';
      const card = document.createElement('div');
      card.className = 'field-card';
      card.innerHTML = `
        <label class="field-label" for="f-${key}">${escapeHtml(m.label)}</label>
        <div class="field-key">${escapeHtml(key)}</div>
        <textarea id="f-${key}" class="input" data-field-key="${escapeAttr(key)}" rows="${key === 'coverLetterShort' ? 5 : 2}">${escapeHtml(val)}</textarea>
      `;
      els.fieldsGrid.appendChild(card);
    }

    profile.customEntries.forEach((entry) => {
      const card = document.createElement('div');
      card.className = 'field-card field-card-custom';
      card.setAttribute('data-entry-id', entry.id);
      card.innerHTML = `
        <div class="field-card-top">
          <label class="field-label" for="ce-t-${entry.id}">Display name</label>
          <button type="button" class="btn ghost field-card-remove" data-remove-custom="${escapeAttr(entry.id)}">Remove</button>
        </div>
        <input type="text" id="ce-t-${entry.id}" class="input field-title-line" data-field="title" value="${escapeAttr(entry.title || '')}" />
        <div class="field-key">${escapeHtml(entry.id)}</div>
        <label class="field-label small" for="ce-p-${entry.id}">Match phrases (comma-separated)</label>
        <input type="text" id="ce-p-${entry.id}" class="input" data-field="patterns" value="${escapeAttr((entry.patterns || []).join(', '))}" />
        <label class="field-label" for="ce-v-${entry.id}">Answer</label>
        <textarea id="ce-v-${entry.id}" class="input" data-field="value" rows="3">${escapeHtml(entry.value || '')}</textarea>
      `;
      els.fieldsGrid.appendChild(card);
    });

    els.fieldsGrid.querySelectorAll('[data-remove-custom]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-remove-custom');
        const profileInner = activeProfile();
        profileInner.customEntries = JobFillCore.removeCustomEntryById(profileInner.customEntries, id);
        persist();
        renderFields();
        fillMapFieldSelect();
      });
    });
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeAttr(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  }

  function collectFieldsFromDom() {
    const profile = activeProfile();
    if (!profile.fields) profile.fields = {};
    els.fieldsGrid.querySelectorAll('textarea[data-field-key]').forEach((ta) => {
      const k = ta.getAttribute('data-field-key');
      profile.fields[k] = ta.value;
    });
    if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
    els.fieldsGrid.querySelectorAll('[data-entry-id]').forEach((card) => {
      const id = card.getAttribute('data-entry-id');
      const entry = profile.customEntries.find((e) => e.id === id);
      if (!entry) return;
      const title = card.querySelector('[data-field="title"]')?.value?.trim() || entry.title;
      const patRaw = card.querySelector('[data-field="patterns"]')?.value || '';
      const patterns = patRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      entry.title = title;
      entry.patterns = patterns.length ? patterns : JobFillCore.patternsFromQuestion(title);
      entry.value = card.querySelector('[data-field="value"]')?.value || '';
    });
  }

  function renderProfileSelect() {
    els.activeProfile.innerHTML = '';
    for (const [id, p] of Object.entries(jobfillData.profiles)) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = p.name || id;
      if (id === jobfillData.activeProfileId) opt.selected = true;
      els.activeProfile.appendChild(opt);
    }
  }

  function renderProfileList() {
    els.profileList.innerHTML = '';
    for (const [id, p] of Object.entries(jobfillData.profiles)) {
      const li = document.createElement('li');
      li.className = 'profile-item';
      const isActive = id === jobfillData.activeProfileId;
      li.innerHTML = `
        <div>
          <strong>${escapeHtml(p.name || id)}</strong>
          ${isActive ? ' <span style="color:var(--accent)">· active</span>' : ''}
        </div>
        <div class="profile-item-actions">
          ${!isActive ? `<button type="button" class="btn ghost" data-act="use" data-id="${escapeAttr(id)}">Use</button>` : ''}
          ${id !== 'default' ? `<button type="button" class="btn ghost" data-act="del" data-id="${escapeAttr(id)}">Remove</button>` : ''}
        </div>
      `;
      els.profileList.appendChild(li);
    }

    els.profileList.querySelectorAll('button[data-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        const act = btn.getAttribute('data-act');
        if (act === 'use') {
          jobfillData.activeProfileId = id;
          persist();
          renderProfileSelect();
          renderProfileList();
          renderFields();
          renderMappings();
          fillMapFieldSelect();
          renderIgnoreList();
        }
        if (act === 'del') {
          if (Object.keys(jobfillData.profiles).length <= 1) return;
          delete jobfillData.profiles[id];
          if (jobfillData.activeProfileId === id) jobfillData.activeProfileId = 'default';
          persist();
          renderProfileSelect();
          renderProfileList();
          renderFields();
          renderMappings();
          fillMapFieldSelect();
          renderIgnoreList();
        }
      });
    });
  }

  function fillMapFieldSelect() {
    els.mapFieldKey.innerHTML = '';
    const ogBuiltin = document.createElement('optgroup');
    ogBuiltin.label = 'Built-in fields';
    for (const key of Object.keys(meta)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = `${meta[key].label} (${key})`;
      ogBuiltin.appendChild(opt);
    }
    els.mapFieldKey.appendChild(ogBuiltin);
    const profile = activeProfile();
    const entries = profile.customEntries || [];
    if (entries.length) {
      const ogCustom = document.createElement('optgroup');
      ogCustom.label = 'Custom answers';
      for (const e of entries) {
        const opt = document.createElement('option');
        opt.value = e.id;
        opt.textContent = `${e.title || 'Custom'} (${e.id})`;
        ogCustom.appendChild(opt);
      }
      els.mapFieldKey.appendChild(ogCustom);
    }
  }

  function renderMappings() {
    const profile = activeProfile();
    const rows = profile.customPatterns || [];
    els.mappingTable.innerHTML = '';
    rows.forEach((row, idx) => {
      const tr = document.createElement('tr');
      const customTitle = (profile.customEntries || []).find((e) => e && e.id === row.fieldKey)?.title;
      const label = meta[row.fieldKey]?.label || customTitle || row.fieldKey;
      tr.innerHTML = `
        <td>${escapeHtml(label)}</td>
        <td>${escapeHtml((row.patterns || []).join(', '))}</td>
        <td><button type="button" class="btn ghost" data-rm="${idx}">Remove</button></td>
      `;
      els.mappingTable.appendChild(tr);
    });
    els.mappingTable.querySelectorAll('button[data-rm]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rm'));
        profile.customPatterns.splice(idx, 1);
        persist();
        renderMappings();
      });
    });
  }

  function syncTeachRow(row) {
    const action = row.querySelector('.pending-action');
    if (!action) return;
    const v = action.value;
    const mapW = row.querySelector('.pending-map-wrap');
    const custW = row.querySelector('.pending-custom-wrap');
    if (mapW) mapW.hidden = v !== 'map';
    if (custW) custW.hidden = v !== 'custom';
  }

  function buildFieldSelectForTeach(selectedKey) {
    const sel = document.createElement('select');
    sel.className = 'pending-map-field input';
    const ogBuiltin = document.createElement('optgroup');
    ogBuiltin.label = 'Built-in fields';
    for (const [k, m] of Object.entries(JobFillCore.BUILTIN_FIELD_META)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = `${m.label} (${k})`;
      if (selectedKey && k === selectedKey) o.selected = true;
      ogBuiltin.appendChild(o);
    }
    sel.appendChild(ogBuiltin);
    const entries = activeProfile().customEntries || [];
    if (entries.length) {
      const ogCustom = document.createElement('optgroup');
      ogCustom.label = 'Custom answers';
      for (const e of entries) {
        const o = document.createElement('option');
        o.value = e.id;
        o.textContent = `${e.title || 'Custom'} (${e.id})`;
        if (selectedKey && e.id === selectedKey) o.selected = true;
        ogCustom.appendChild(o);
      }
      sel.appendChild(ogCustom);
    }
    if (!selectedKey && sel.options[0]) sel.selectedIndex = 0;
    return sel;
  }

  function appendTeachRow(container, it) {
    const row = document.createElement('div');
    row.className = 'discover-teach-card';
    row.dataset.qkey = it.qKey || '';
    row.dataset.question = it.question || '';

    if (it.reason === 'empty_builtin' && it.fieldKey) {
      const b = document.createElement('div');
      b.className = 'pending-badge';
      b.textContent = 'Matched profile field · empty — map elsewhere or fill value';
      row.appendChild(b);
    } else {
      const b = document.createElement('div');
      b.className = 'pending-badge';
      b.textContent = 'Unknown label';
      row.appendChild(b);
    }

    const qEl = document.createElement('div');
    qEl.className = 'pending-q';
    qEl.textContent = it.question || '(no label)';
    row.appendChild(qEl);
    if (it.tag) {
      const t = document.createElement('div');
      t.style.cssText = 'font-size:0.72rem;color:var(--muted);margin-top:0.25rem';
      t.textContent = it.tag;
      row.appendChild(t);
    }

    const qLab = document.createElement('div');
    qLab.className = 'pending-label';
    qLab.textContent = 'What should JobFill do?';
    row.appendChild(qLab);

    const action = document.createElement('select');
    action.className = 'pending-action input';
    action.innerHTML = `
      <option value="skip">Decide later</option>
      <option value="map">Link to a saved answer field…</option>
      <option value="custom">Custom answer (this label only)…</option>
      <option value="ignore_once">Ignore until I close the browser</option>
      <option value="ignore_always">Never autofill this label</option>
    `;
    row.appendChild(action);

    const mapWrap = document.createElement('div');
    mapWrap.className = 'pending-sub pending-map-wrap';
    mapWrap.hidden = true;
    const mapHint = document.createElement('div');
    mapHint.className = 'pending-mini';
    mapHint.textContent = 'Use the value from this profile field:';
    mapWrap.appendChild(mapHint);
    mapWrap.appendChild(buildFieldSelectForTeach(it.fieldKey || ''));
    const mapVal = document.createElement('input');
    mapVal.type = 'text';
    mapVal.className = 'pending-map-value pending-input';
    mapVal.placeholder = 'Optional: save text into that field now';
    mapWrap.appendChild(mapVal);
    row.appendChild(mapWrap);

    const customWrap = document.createElement('div');
    customWrap.className = 'pending-sub pending-custom-wrap';
    customWrap.hidden = true;
    const cHint = document.createElement('div');
    cHint.className = 'pending-mini';
    cHint.textContent = 'Stored only for this kind of label:';
    customWrap.appendChild(cHint);
    const customInp = document.createElement('input');
    customInp.type = 'text';
    customInp.className = 'pending-custom pending-input';
    customInp.placeholder = 'Custom answer';
    customWrap.appendChild(customInp);
    row.appendChild(customWrap);

    container.appendChild(row);
    syncTeachRow(row);
  }

  function renderIgnoreList() {
    const profile = activeProfile();
    const rows = profile.alwaysIgnore || [];
    els.ignoreTable.innerHTML = '';
    if (!rows.length) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="2">No permanent ignores yet.</td>`;
      els.ignoreTable.appendChild(tr);
      return;
    }
    rows.forEach((row, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${escapeHtml((row.patterns || []).join(', '))}</td>
        <td><button type="button" class="btn ghost" data-ri="${idx}">Remove</button></td>
      `;
      els.ignoreTable.appendChild(tr);
    });
    els.ignoreTable.querySelectorAll('button[data-ri]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-ri'));
        profile.alwaysIgnore.splice(idx, 1);
        persist();
        renderIgnoreList();
      });
    });
  }

  function renderDiscover() {
    chrome.storage.local.get(['jobfillLastScan'], (r) => {
      const scan = r.jobfillLastScan;
      els.discoverList.innerHTML = '';
      discoverRows = [];
      if (!scan) {
        els.discoverMeta.textContent = 'No scan yet. Open a job application, click the JobFill icon, then “Scan page”.';
        els.discoverActions.hidden = true;
        return;
      }
      const when = scan.at ? new Date(scan.at).toLocaleString() : '';
      els.discoverMeta.innerHTML = `${escapeHtml(scan.url || '')}<br/><span style="color:var(--muted)">${escapeHtml(when)}</span>`;

      const mergedMap = new Map();

      (scan.unknown || []).forEach((u) => {
        const qKey = u.qKey || JobFillCore.normalize(u.question);
        if (!qKey) return;
        if (mergedMap.has(qKey)) return;
        mergedMap.set(qKey, {
          qKey,
          question: u.question,
          reason: 'unmatched',
          tag: u.tag,
        });
      });
      (scan.mappedEmpty || []).forEach((u) => {
        const qKey = u.qKey || JobFillCore.normalize(u.question);
        if (!qKey) return;
        if (mergedMap.has(qKey)) return;
        mergedMap.set(qKey, {
          qKey,
          question: u.question,
          reason: 'empty_builtin',
          fieldKey: u.fieldKey,
          tag: u.tag,
        });
      });

      discoverRows = Array.from(mergedMap.values());

      if (!discoverRows.length) {
        els.discoverList.innerHTML =
          '<p class="meta">Nothing to teach from this scan — all fields matched, were ignored, or labels were not readable.</p>';
        els.discoverActions.hidden = true;
        return;
      }

      els.discoverActions.hidden = false;

      discoverRows.forEach((item) => appendTeachRow(els.discoverList, item));
    });
  }

  els.discoverList.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('pending-action')) {
      syncTeachRow(t.closest('.discover-teach-card'));
    }
  });

  function saveDiscoverAnswers() {
    const profile = activeProfile();
    profile.fields = JobFillCore.mergeFieldsWithDefaults(profile.fields);
    if (!Array.isArray(profile.customPatterns)) profile.customPatterns = [];
    if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
    if (!Array.isArray(profile.freeformMappings)) profile.freeformMappings = [];
    if (!Array.isArray(profile.alwaysIgnore)) profile.alwaysIgnore = [];

    sessionGetKeysOpt((keySet) => {
      let n = 0;

      els.discoverList.querySelectorAll('.discover-teach-card').forEach((row) => {
        const action = row.querySelector('.pending-action')?.value || 'skip';
        const qKey = row.dataset.qkey || '';
        const question = row.dataset.question || '';

        if (action === 'skip') return;

        if (action === 'ignore_once' && qKey) {
          keySet.add(qKey);
          n++;
          return;
        }

        if (action === 'ignore_always') {
          profile.alwaysIgnore = JobFillCore.addAlwaysIgnoreEntry(profile.alwaysIgnore, question);
          n++;
          return;
        }

        if (action === 'map') {
          const fk = row.querySelector('.pending-map-field')?.value;
          if (!fk) return;
          const val = row.querySelector('.pending-map-value')?.value?.trim() || '';
          const prevP = JSON.stringify(profile.customPatterns);
          profile.customPatterns = JobFillCore.mergeMappingPattern(profile.customPatterns, fk, question);
          const merged = prevP !== JSON.stringify(profile.customPatterns);
          const isCustom = (profile.customEntries || []).some((e) => e && e.id === fk);
          if (isCustom) {
            if (val) {
              const ce = profile.customEntries.find((e) => e.id === fk);
              if (ce) ce.value = val;
            }
          } else if (val && !JobFillCore.BUILTIN_FIELD_META[fk]?.isFile) {
            profile.fields[fk] = val;
          }
          if (merged || val) n++;
          return;
        }

        if (action === 'custom') {
          const val = row.querySelector('.pending-custom')?.value?.trim() || '';
          if (!val) return;
          if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
          profile.customEntries = JobFillCore.upsertCustomEntry(profile.customEntries, question, val, null);
          n++;
        }
      });

      if (!n) {
        showToast('Choose an action other than Decide later for at least one label.');
        return;
      }

      jobfillData.profiles[jobfillData.activeProfileId] = profile;
      sessionSetKeysOpt(Array.from(keySet), () => {
        chrome.storage.local.set({ jobfillData }, () => {
          showToast(`Saved ${n} choice(s)`);
          renderFields();
          renderMappings();
          fillMapFieldSelect();
          renderIgnoreList();
          renderDiscover();
        });
      });
    });
  }

  function navigate(panel) {
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('is-active', b.dataset.panel === panel));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('is-visible', p.dataset.panel === panel));
    const copy = panelCopy[panel];
    if (copy) {
      els.panelTitle.textContent = copy.title;
      els.panelDesc.textContent = copy.desc;
    }
    if (panel === 'discover') renderDiscover();
    if (panel === 'mappings') {
      fillMapFieldSelect();
      renderIgnoreList();
    }
  }

  els.nav.addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    navigate(btn.dataset.panel);
  });

  els.activeProfile.addEventListener('change', () => {
    jobfillData.activeProfileId = els.activeProfile.value;
    persist();
    renderFields();
    renderMappings();
    fillMapFieldSelect();
    renderIgnoreList();
    renderProfileList();
  });

  els.saveBtn.addEventListener('click', () => {
    collectFieldsFromDom();
    persist();
  });

  els.addProfileBtn.addEventListener('click', () => {
    const name = els.newProfileName.value.trim();
    if (!name) {
      showToast('Enter a profile name');
      return;
    }
    const id = 'p_' + Math.random().toString(36).slice(2, 10);
    const base = activeProfile();
    jobfillData.profiles[id] = {
      name,
      fields: JSON.parse(JSON.stringify(base.fields || {})),
      attachments: JSON.parse(JSON.stringify(base.attachments || {})),
      customPatterns: JSON.parse(JSON.stringify(base.customPatterns || [])),
      freeformMappings: [],
      customEntries: JSON.parse(JSON.stringify(base.customEntries || [])),
      alwaysIgnore: JSON.parse(JSON.stringify(base.alwaysIgnore || [])),
    };
    jobfillData.activeProfileId = id;
    els.newProfileName.value = '';
    persist();
    renderProfileSelect();
    renderProfileList();
    renderFields();
    renderMappings();
    fillMapFieldSelect();
    renderIgnoreList();
    showToast('Profile created');
  });

  els.addMappingBtn.addEventListener('click', () => {
    const fieldKey = els.mapFieldKey.value;
    const raw = els.mapPatterns.value.trim();
    if (!raw) {
      showToast('Add at least one phrase');
      return;
    }
    const patterns = JobFillCore.filterNonRedundantPatterns(
      fieldKey,
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );
    if (!patterns.length) {
      showToast('Those phrases are already covered by built-in matching — no extra mapping needed.');
      return;
    }
    const profile = activeProfile();
    if (!profile.customPatterns) profile.customPatterns = [];
    profile.customPatterns.push({ fieldKey, patterns });
    els.mapPatterns.value = '';
    persist();
    renderMappings();
    showToast('Mapping added');
  });

  els.exportBtn.addEventListener('click', () => {
    collectFieldsFromDom();
    const blob = new Blob([JSON.stringify({ jobfillData, exportedAt: new Date().toISOString() }, null, 2)], {
      type: 'application/json',
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `jobfill-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('Download started');
  });

  function mergeImportedPayload(parsed) {
    if (parsed.jobfillData && typeof parsed.jobfillData === 'object') {
      jobfillData = migrateJobfillData(parsed.jobfillData);
      if (!jobfillData.profiles?.default) {
        throw new Error('Invalid backup: missing profiles');
      }
      return;
    }
    if (parsed.version === 1 && parsed.fields && typeof parsed.fields === 'object') {
      const profile = activeProfile();
      profile.fields = { ...JobFillCore.defaultFields(), ...parsed.fields };
      for (const fk of Object.keys(profile.fields)) {
        if (JobFillCore.BUILTIN_FIELD_META[fk]?.isFile) delete profile.fields[fk];
      }
      profile.attachments =
        parsed.attachments && typeof parsed.attachments === 'object' ? parsed.attachments : {};
      if (Array.isArray(parsed.customPatterns)) profile.customPatterns = parsed.customPatterns;
      if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
      if (Array.isArray(parsed.customEntries)) profile.customEntries = parsed.customEntries;
      if (Array.isArray(parsed.freeformMappings) && parsed.freeformMappings.length) {
        for (const row of parsed.freeformMappings) {
          const pats = row.patterns || [];
          const key = pats[0] ? JobFillCore.normalize(pats[0]) : '';
          const dup = profile.customEntries.some(
            (e) => e.patterns && e.patterns[0] && JobFillCore.normalize(e.patterns[0]) === key && key
          );
          if (!dup && pats.length) {
            profile.customEntries.push({
              id: JobFillCore.newCustomEntryId(),
              title: String(pats[0]).slice(0, 120),
              value: row.value || '',
              patterns: pats,
            });
          }
        }
      }
      profile.freeformMappings = [];
      if (Array.isArray(parsed.alwaysIgnore)) profile.alwaysIgnore = parsed.alwaysIgnore;
      return;
    }
    throw new Error('Unrecognized JSON shape. Use a JobFill export or user-data.example.json style file.');
  }

  function applyImportFromText(jsonText) {
    const parsed = JSON.parse(jsonText);
    mergeImportedPayload(parsed);
    chrome.storage.local.set({ jobfillData }, () => {
      showToast('Import complete');
      els.importStatus.textContent = 'Import successful. Review your answers and save if needed.';
      renderProfileSelect();
      renderProfileList();
      renderFields();
      renderMappings();
      fillMapFieldSelect();
      renderIgnoreList();
    });
  }

  els.importFile.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    els.importStatus.textContent = '';
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        applyImportFromText(String(reader.result));
      } catch (err) {
        els.importStatus.textContent = String(err.message || err);
        showToast('Import failed');
      }
    };
    reader.readAsText(file);
  });

  if (els.importDropzone) {
    const zone = els.importDropzone;
    ['dragenter', 'dragover'].forEach((type) => {
      zone.addEventListener(type, (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        zone.classList.add('import-drop-active');
      });
    });
    zone.addEventListener('dragleave', (ev) => {
      if (!zone.contains(ev.relatedTarget)) zone.classList.remove('import-drop-active');
    });
    zone.addEventListener('drop', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.remove('import-drop-active');
      const file = ev.dataTransfer?.files?.[0];
      els.importStatus.textContent = '';
      if (!file) return;
      const ok = file.type === 'application/json' || /\.json$/i.test(file.name);
      if (!ok) {
        showToast('Drop a .json file');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          applyImportFromText(String(reader.result));
        } catch (err) {
          els.importStatus.textContent = String(err.message || err);
          showToast('Import failed');
        }
      };
      reader.readAsText(file);
    });
  }

  els.discoverSaveBtn.addEventListener('click', saveDiscoverAnswers);

  els.addCustomEntryBtn.addEventListener('click', () => {
    const title = els.newCustomTitle.value.trim();
    const value = els.newCustomValue.value.trim();
    const extra = els.newCustomPhrases.value.trim();
    if (!title || !value) {
      showToast('Enter a display name and answer.');
      return;
    }
    const profile = activeProfile();
    if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
    const patterns = extra
      ? extra
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : JobFillCore.patternsFromQuestion(title);
    profile.customEntries.push({
      id: JobFillCore.newCustomEntryId(),
      title,
      value,
      patterns,
    });
    els.newCustomTitle.value = '';
    els.newCustomValue.value = '';
    els.newCustomPhrases.value = '';
    persist();
    renderFields();
    fillMapFieldSelect();
    showToast('Custom answer added');
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.jobfillData || !changes.jobfillData.newValue) return;
    jobfillData = changes.jobfillData.newValue;
    renderProfileSelect();
    renderProfileList();
    fillMapFieldSelect();
    renderFields();
    renderMappings();
    renderIgnoreList();
    renderDiscover();
  });

  loadState(() => {
    renderProfileSelect();
    renderProfileList();
    fillMapFieldSelect();
    renderFields();
    renderMappings();
    renderIgnoreList();
    navigate('desk');
  });
})();
