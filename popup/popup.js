(function () {
  const stats = document.getElementById('stats');
  const btnFill = document.getElementById('btnFill');
  const btnScan = document.getElementById('btnScan');
  const btnHi = document.getElementById('btnHi');
  const btnDesk = document.getElementById('btnDesk');
  const pending = document.getElementById('pending');
  const pendingList = document.getElementById('pendingList');
  const pendingDesc = document.getElementById('pendingDesc');
  const btnSaveTeach = document.getElementById('btnSaveTeach');
  const btnDismissTeach = document.getElementById('btnDismissTeach');
  const statusStrip = document.getElementById('statusStrip');
  const statusText = document.getElementById('statusText');
  const statusDot = document.getElementById('statusDot');
  const actionGroup = document.getElementById('actionGroup');

  let highlightOn = false;

  function setAppState(state, label) {
    if (statusStrip) statusStrip.dataset.state = state;
    if (statusText) statusText.textContent = label;
  }

  function setBusy(busy) {
    [btnFill, btnScan, btnHi, btnSaveTeach, btnDismissTeach].forEach((b) => {
      if (b) b.disabled = !!busy;
    });
    if (actionGroup) actionGroup.style.opacity = busy ? '0.55' : '';
    if (actionGroup) actionGroup.style.pointerEvents = busy ? 'none' : '';
  }

  function sessionGetKeys(cb) {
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

  function sessionSetKeys(arr, cb) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) {
        if (cb) cb();
        return;
      }
      chrome.storage.session.set({ ignoreOnceQKeys: arr }, () => {
        if (cb) cb();
      });
    } catch (e) {
      if (cb) cb();
    }
  }

  function activeTab() {
    return new Promise((resolve) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => resolve(tabs[0]));
    });
  }

  function sendToTab(msg) {
    return activeTab().then((tab) => {
      if (!tab?.id) throw new Error('No active tab');
      if (tab.url?.startsWith('chrome://') || tab.url?.startsWith('edge://') || tab.url?.startsWith('about:')) {
        throw new Error('Cannot run on this page. Open a normal website.');
      }
      return new Promise((resolve, reject) => {
        chrome.tabs.sendMessage(tab.id, msg, (response) => {
          const err = chrome.runtime.lastError;
          if (err) {
            reject(new Error('Refresh the page and try again — the JobFill content script needs a loaded tab.'));
            return;
          }
          resolve(response);
        });
      });
    });
  }

  function setStats(text) {
    stats.textContent = text;
  }

  function syncPendingRow(row) {
    const action = row.querySelector('.pending-action');
    if (!action) return;
    const v = action.value;
    const mapW = row.querySelector('.pending-map-wrap');
    const custW = row.querySelector('.pending-custom-wrap');
    if (mapW) mapW.hidden = v !== 'map';
    if (custW) custW.hidden = v !== 'custom';
  }

  function buildFieldSelect(selectedKey) {
    const sel = document.createElement('select');
    sel.className = 'pending-map-field input';
    for (const [k, m] of Object.entries(JobFillCore.BUILTIN_FIELD_META)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = `${m.label} (${k})`;
      if (selectedKey && k === selectedKey) o.selected = true;
      sel.appendChild(o);
    }
    if (!selectedKey && sel.options[0]) sel.selectedIndex = 0;
    return sel;
  }

  function renderPendingPanel() {
    chrome.storage.local.get(['jobfillPendingUnknown'], (r) => {
      const block = r.jobfillPendingUnknown;
      const items = block?.items || [];

      if (!items.length) {
        pending.hidden = true;
        pendingList.innerHTML = '';
        return;
      }

      pending.hidden = false;
      const src = block.source === 'scan' ? 'Last scan' : 'Last fill';
      pendingDesc.textContent = `${src} · ${items.length} label(s). For each, choose one action — matching ignores case and punctuation.`;

      pendingList.innerHTML = '';

      items.forEach((it) => {
        const row = document.createElement('div');
        row.className = 'pending-row';
        row.dataset.qkey = it.qKey || '';
        row.dataset.question = it.question || '';

        if (it.reason === 'empty_builtin' && it.fieldKey) {
          const b = document.createElement('div');
          b.className = 'pending-badge';
          b.textContent = 'Matched profile field · empty — map elsewhere or fill value';
          row.appendChild(b);
        } else if (it.reason === 'error') {
          const b = document.createElement('div');
          b.className = 'pending-badge';
          b.textContent = 'Fill error — set mapping or custom answer';
          row.appendChild(b);
        } else {
          const b = document.createElement('div');
          b.className = 'pending-badge';
          b.textContent = 'Unknown label';
          row.appendChild(b);
        }

        const qEl = document.createElement('div');
        qEl.className = 'pending-q';
        qEl.textContent = it.question || '(no label text)';
        row.appendChild(qEl);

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
        mapHint.textContent = 'Use the value from this profile field (case-insensitive label match):';
        mapWrap.appendChild(mapHint);
        mapWrap.appendChild(buildFieldSelect(it.fieldKey || ''));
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
        cHint.textContent = 'Stored only for labels like this one:';
        customWrap.appendChild(cHint);
        const customInp = document.createElement('input');
        customInp.type = 'text';
        customInp.className = 'pending-custom pending-input';
        customInp.placeholder = 'Custom answer';
        customWrap.appendChild(customInp);
        row.appendChild(customWrap);

        pendingList.appendChild(row);
        syncPendingRow(row);
      });

      pendingList.querySelectorAll('.pending-row').forEach((row) => syncPendingRow(row));
    });
  }

  pendingList.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('pending-action')) {
      syncPendingRow(t.closest('.pending-row'));
    }
  });

  function saveTeachings() {
    chrome.storage.local.get(['jobfillData', 'jobfillPendingUnknown'], (r) => {
      const data = r.jobfillData;
      const pend = r.jobfillPendingUnknown;
      if (!data?.profiles || !pend?.items?.length) {
        setStats('Nothing to save.');
        return;
      }

      const pid = data.activeProfileId;
      const profile = data.profiles[pid];
      if (!profile) return;

      profile.fields = JobFillCore.mergeFieldsWithDefaults(profile.fields);
      if (!Array.isArray(profile.customPatterns)) profile.customPatterns = [];
      if (!Array.isArray(profile.customEntries)) profile.customEntries = [];
      if (!Array.isArray(profile.freeformMappings)) profile.freeformMappings = [];
      if (!Array.isArray(profile.alwaysIgnore)) profile.alwaysIgnore = [];

      sessionGetKeys((keySet) => {
        let n = 0;
        pendingList.querySelectorAll('.pending-row').forEach((row) => {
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
            profile.customPatterns = JobFillCore.mergeMappingPattern(profile.customPatterns, fk, question);
            if (val) profile.fields[fk] = val;
            n++;
            return;
          }

          if (action === 'custom') {
            const val = row.querySelector('.pending-custom')?.value?.trim() || '';
            if (!val) return;
            profile.customEntries = JobFillCore.upsertCustomEntry(profile.customEntries || [], question, val, null);
            n++;
          }
        });

        if (!n) {
          setStats('Pick an action other than “Decide later” for at least one label, or use Dismiss.');
          return;
        }

        data.profiles[pid] = profile;
        sessionSetKeys(Array.from(keySet), () => {
          chrome.storage.local.set({ jobfillData: data, jobfillPendingUnknown: null }, () => {
            setAppState('ok', 'Saved');
            setStats(`Saved ${n} choice(s). Reload the tab and run Fill again.`);
            pending.hidden = true;
            pendingList.innerHTML = '';
          });
        });
      });
    });
  }

  function dismissPending() {
    chrome.storage.local.remove(['jobfillPendingUnknown'], () => {
      pending.hidden = true;
      pendingList.innerHTML = '';
    });
  }

  btnFill.addEventListener('click', () => {
    setAppState('working', 'Filling…');
    setBusy(true);
    sendToTab({ type: 'JOBFILL_FILL' })
      .then((res) => {
        setBusy(false);
        if (!res) {
          setAppState('error', 'No response');
          setStats('No response from the page. Reload the tab and try again.');
          return;
        }
        if (res.ok === false && res.error) {
          setAppState('error', 'Error');
          setStats(res.error);
          return;
        }
        setAppState('ok', 'Done');
        const u = res.unknown?.length ? ` · ${res.unknown.length} to review` : '';
        const sk = res.skipped ? ` · ${res.skipped} skipped (session/ignore)` : '';
        setStats(`Filled ${res.filled} of ${res.total}.${sk}${u} Choose an action per label below, then save.`);
        renderPendingPanel();
      })
      .catch((e) => {
        setBusy(false);
        setAppState('error', 'Failed');
        setStats(e.message || String(e));
      });
  });

  btnScan.addEventListener('click', () => {
    setAppState('working', 'Scanning…');
    setBusy(true);
    sendToTab({ type: 'JOBFILL_SCAN' })
      .then((r) => {
        setBusy(false);
        if (!r) {
          setAppState('error', 'No response');
          setStats('No response from the page. Reload the tab.');
          return;
        }
        if (r.ok === false && r.error) {
          setAppState('error', 'Error');
          setStats(r.error);
          return;
        }
        setAppState('ok', 'Done');
        const un = (r.unknown || []).length;
        const me = (r.mappedEmpty || []).length;
        setStats(`Scan: ${un} unknown, ${me} empty profile field(s). Set one action per row below.`);
        renderPendingPanel();
      })
      .catch((e) => {
        setBusy(false);
        setAppState('error', 'Failed');
        setStats(e.message || String(e));
      });
  });

  btnHi.addEventListener('click', () => {
    highlightOn = !highlightOn;
    setAppState('working', highlightOn ? 'Highlight…' : 'Clear…');
    setBusy(true);
    sendToTab({ type: 'JOBFILL_HIGHLIGHT', on: highlightOn })
      .then((r) => {
        setBusy(false);
        if (r && r.ok === false && r.error) {
          setAppState('error', 'Error');
          setStats(r.error);
          return;
        }
        setAppState('ok', highlightOn ? 'Highlight on' : 'Ready');
        setStats(highlightOn ? 'Highlighting gaps. Click again to clear.' : 'Highlight cleared.');
      })
      .catch((e) => {
        setBusy(false);
        setAppState('error', 'Failed');
        setStats(e.message || String(e));
      });
  });

  btnDesk.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
  });

  btnSaveTeach.addEventListener('click', saveTeachings);
  btnDismissTeach.addEventListener('click', dismissPending);

  setAppState('idle', 'Ready');
  renderPendingPanel();
})();
