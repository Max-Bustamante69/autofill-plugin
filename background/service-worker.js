importScripts(chrome.runtime.getURL('lib/jobfill-core.js'));

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['jobfillData'], (data) => {
    if (data.jobfillData) return;
    const fields = JobFillCore.defaultFields();
    chrome.storage.local.set({
      jobfillData: {
        version: 1,
        activeProfileId: 'default',
        profiles: {
          default: {
            name: 'Default',
            fields,
            attachments: {},
            customPatterns: [],
            freeformMappings: [],
            customEntries: [],
            alwaysIgnore: [],
          },
        },
      },
    });
  });
});
