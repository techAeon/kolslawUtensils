// Runs on Patent Center only if the user turns on "Remember receipts" in Settings. It keeps the
// details of the last receipt in this browser, so they are there on the payment page. It never changes the page.
(async () => {
  const {readReceipt} = await import(chrome.runtime.getURL("receipt.js"));
  let last = "", timer;
  const look = async () => {
    try {
      const data = readReceipt();
      if (data.kind !== "receipt" || !(data.applicationNumber || data.attorneyDocketNumber)) return;
      const key = [data.applicationNumber, data.attorneyDocketNumber, data.receiptDate, data.confirmationNumber, data.title].join("|");
      if (key === last) return;
      last = key;
      await chrome.storage.local.set({lastReceipt: {...data, readAt: Date.now()}});
    } catch { observer.disconnect(); /* the extension was reloaded or removed */ }
  };
  const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(look, 800); });
  observer.observe(document.documentElement, {childList: true, subtree: true});
  look();
})();
