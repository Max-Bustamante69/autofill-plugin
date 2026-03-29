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

  function mergeFillResults(results) {
    let filled = 0;
    let skipped = 0;
    let total = 0;
    const unknown = [];
    let profileName = '';
    for (const r of results) {
      if (!r || r.ok === false) continue;
      filled += r.filled || 0;
      skipped += r.skipped || 0;
      total += r.total || 0;
      if (r.unknown && r.unknown.length) unknown.push(...r.unknown);
      if (r.profileName) profileName = r.profileName;
    }
    const byKey = new Map();
    for (const u of unknown) {
      const k = u.qKey || u.question || '';
      if (k && !byKey.has(k)) byKey.set(k, u);
    }
    return {
      ok: true,
      filled,
      skipped,
      total,
      unknown: [...byKey.values()],
      profileName,
    };
  }

  function dedupePendingItems(items) {
    const map = new Map();
    for (const row of items) {
      const k = row.qKey || row.question || '';
      if (!k) continue;
      if (!map.has(k)) map.set(k, row);
    }
    return Array.from(map.values());
  }

  /** Popup teach panel reads `jobfillPendingUnknown` — scan must merge into this queue (Discover still uses jobfillLastScan). */
  function mergePendingQueue(newItems, source, tabUrl) {
    return new Promise((resolve) => {
      if (!newItems || !newItems.length) {
        resolve();
        return;
      }
      chrome.storage.local.get(['jobfillPendingUnknown'], (r) => {
        if (chrome.runtime.lastError) {
          resolve();
          return;
        }
        const prev = r.jobfillPendingUnknown?.items || [];
        const map = new Map();
        for (const it of prev) {
          const k = it.qKey || it.question || '';
          if (k) map.set(k, it);
        }
        for (const it of newItems) {
          const k = it.qKey || it.question || '';
          if (k) map.set(k, it);
        }
        const items = [...map.values()];
        chrome.storage.local.set(
          {
            jobfillPendingUnknown: {
              source,
              at: Date.now(),
              url: tabUrl || '',
              items,
            },
          },
          () => resolve()
        );
      });
    });
  }

  function buildTeachItemsFromFill(res) {
    if (!res || !res.unknown || !res.unknown.length) return [];
    return dedupePendingItems(
      res.unknown.map((u) => ({
        qKey: u.qKey,
        question: u.question,
        reason: u.reason,
        fieldKey: u.fieldKey,
        tag: u.tag,
      }))
    );
  }

  function buildTeachItemsFromScan(r) {
    const items = [];
    for (const u of r.unknown || []) {
      items.push({
        qKey: u.qKey,
        question: u.question,
        reason: 'unmatched',
        tag: u.tag,
      });
    }
    for (const u of r.mappedEmpty || []) {
      items.push({
        qKey: u.qKey,
        question: u.question,
        reason: u.reason || 'empty_builtin',
        fieldKey: u.fieldKey,
        tag: u.tag,
      });
    }
    return dedupePendingItems(items);
  }

  function persistFillTeachQueue(res, tabUrl) {
    return mergePendingQueue(buildTeachItemsFromFill(res), 'fill', tabUrl);
  }

  function persistScanForDeskAndPopup(r, tabUrl) {
    return new Promise((resolve) => {
      chrome.storage.local.set(
        {
          jobfillLastScan: {
            unknown: r.unknown || [],
            mappedEmpty: r.mappedEmpty || [],
            url: tabUrl || '',
            at: Date.now(),
          },
        },
        () => {
          if (chrome.runtime.lastError) {
            resolve();
            return;
          }
          mergePendingQueue(buildTeachItemsFromScan(r), 'scan', tabUrl).then(resolve);
        }
      );
    });
  }

  function mergeScanResults(results) {
    const unknown = [];
    const mappedEmpty = [];
    for (const r of results) {
      if (!r || r.ok === false) continue;
      if (r.unknown && r.unknown.length) unknown.push(...r.unknown);
      if (r.mappedEmpty && r.mappedEmpty.length) mappedEmpty.push(...r.mappedEmpty);
    }
    const uk = new Map();
    for (const u of unknown) {
      const k = u.qKey || u.question || '';
      if (k && !uk.has(k)) uk.set(k, u);
    }
    const mk = new Map();
    for (const u of mappedEmpty) {
      const k = u.qKey || u.question || '';
      if (k && !mk.has(k)) mk.set(k, u);
    }
    return {
      ok: true,
      unknown: [...uk.values()],
      mappedEmpty: [...mk.values()],
    };
  }

  /**
   * With all_frames, forms may live in iframes — message every frame that has our content script.
   */
  function sendToTab(msg) {
    return activeTab().then((tab) => {
      if (!tab?.id) throw new Error('No active tab');
      if (tab.url?.startsWith('chrome://') || tab.url?.startsWith('edge://') || tab.url?.startsWith('about:')) {
        throw new Error('Cannot run on this page. Open a normal website.');
      }
      return new Promise((resolve, reject) => {
        const tabId = tab.id;
        const finishMainOnly = () => {
          chrome.tabs.sendMessage(tabId, msg, (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error('Refresh the page and try again — the JobFill content script needs a loaded tab.'));
              return;
            }
            resolve(response);
          });
        };

        if (!chrome.webNavigation || !chrome.webNavigation.getAllFrames) {
          finishMainOnly();
          return;
        }

        chrome.webNavigation.getAllFrames({ tabId }, (frames) => {
          if (chrome.runtime.lastError || !frames || !frames.length) {
            finishMainOnly();
            return;
          }

          const frameIds = frames.map((f) => f.frameId);
          const results = [];
          let pending = frameIds.length;

          frameIds.forEach((frameId) => {
            chrome.tabs.sendMessage(tabId, msg, { frameId }, (response) => {
              if (!chrome.runtime.lastError && response != null) {
                results.push(response);
              }
              pending--;
              if (pending > 0) return;

              if (results.length === 0) {
                reject(new Error('Refresh the page and try again — the JobFill content script needs a loaded tab.'));
                return;
              }

              if (msg.type === 'JOBFILL_FILL') {
                resolve(mergeFillResults(results));
              } else if (msg.type === 'JOBFILL_SCAN') {
                resolve(mergeScanResults(results));
              } else if (msg.type === 'JOBFILL_HIGHLIGHT') {
                resolve({ ok: true });
              } else {
                resolve(results[0]);
              }
            });
          });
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

  function buildFieldSelect(selectedKey, profile) {
    const sel = document.createElement('select');
    sel.className = 'pending-map-field input';
    const ogBuiltin = document.createElement('optgroup');
    ogBuiltin.label = 'Built-in fields';
    for (const [k, m] of Object.entries(JobFillCore.BUILTIN_FIELD_META)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = `${m.label} (${k})`;
      ogBuiltin.appendChild(o);
    }
    sel.appendChild(ogBuiltin);
    const entries = profile?.customEntries || [];
    if (entries.length) {
      const ogCustom = document.createElement('optgroup');
      ogCustom.label = 'Custom answers';
      for (const e of entries) {
        const o = document.createElement('option');
        o.value = e.id;
        o.textContent = `${e.title || 'Custom'} (${e.id})`;
        ogCustom.appendChild(o);
      }
      sel.appendChild(ogCustom);
    }
    if (selectedKey) {
      for (let i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === selectedKey) {
          sel.selectedIndex = i;
          break;
        }
      }
    } else if (sel.options[0]) sel.selectedIndex = 0;
    return sel;
  }

  function renderPendingPanel() {
    chrome.storage.local.get(['jobfillPendingUnknown', 'jobfillData'], (r) => {
      const block = r.jobfillPendingUnknown;
      const items = block?.items || [];
      const data = r.jobfillData;
      const profile = data?.profiles?.[data?.activeProfileId] || data?.profiles?.default;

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

        if ((it.reason === 'empty_builtin' || it.reason === 'empty_custom') && it.fieldKey) {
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
        mapWrap.appendChild(buildFieldSelect(it.fieldKey || '', profile));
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
            pending.hidden = true;
            pendingList.innerHTML = '';
            fillPageAndRefreshQueue({ statsPrefix: `Saved ${n} choice(s).` });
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

  /**
   * Runs fill, merges new gaps into the teach queue, refreshes the panel.
   * @param {{ statsPrefix?: string }} opts - optional prefix after save (e.g. "Saved 3 choice(s).")
   */
  function fillPageAndRefreshQueue(opts) {
    const prefix = opts && opts.statsPrefix;
    setAppState('working', 'Filling…');
    setBusy(true);
    return sendToTab({ type: 'JOBFILL_FILL' })
      .then((res) => {
        setBusy(false);
        if (!res) {
          setAppState('error', 'No response');
          setStats('No response from the page. Reload the tab and try again.');
          return null;
        }
        if (res.ok === false && res.error) {
          setAppState('error', 'Error');
          setStats(res.error);
          return null;
        }
        return activeTab().then((tab) =>
          persistFillTeachQueue(res, tab?.url).then(() => res)
        );
      })
      .then((res) => {
        if (!res) return null;
        setAppState('ok', 'Done');
        const u = res.unknown?.length ? ` · ${res.unknown.length} to review` : '';
        const sk = res.skipped ? ` · ${res.skipped} skipped (session/ignore)` : '';
        if (prefix) {
          setStats(`${prefix} Filled ${res.filled} of ${res.total}.${sk}${u}`);
        } else {
          setStats(`Filled ${res.filled} of ${res.total}.${sk}${u} Choose an action per label below, then save.`);
        }
        renderPendingPanel();
        return res;
      })
      .catch((e) => {
        setBusy(false);
        setAppState('error', 'Failed');
        setStats(e.message || String(e));
        return null;
      });
  }

  btnFill.addEventListener('click', () => {
    fillPageAndRefreshQueue();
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
          return null;
        }
        if (r.ok === false && r.error) {
          setAppState('error', 'Error');
          setStats(r.error);
          return null;
        }
        return activeTab().then((tab) => persistScanForDeskAndPopup(r, tab?.url).then(() => r));
      })
      .then((r) => {
        if (!r) return;
        setAppState('ok', 'Done');
        const un = (r.unknown || []).length;
        const me = (r.mappedEmpty || []).length;
        setStats(`Scan: ${un} unknown, ${me} empty profile field(s). Set one action per row below, then save.`);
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
