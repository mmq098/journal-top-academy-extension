
(function (root) {
  const JournalExt = root.JournalExt || (root.JournalExt = {});

  const messaging = {

    send(type, payload = {}, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("messaging: timeout")),
          timeoutMs
        );
        try {
          chrome.runtime.sendMessage({ type, payload }, (response) => {
            clearTimeout(timer);
            const err = chrome.runtime.lastError;
            if (err) reject(new Error(err.message));
            else resolve(response);
          });
        } catch (e) {
          clearTimeout(timer);
          reject(e);
        }
      });
    },

    on(type, handler) {
      const listener = (msg, sender, sendResponse) => {
        if (!msg || msg.type !== type) return false;
        Promise.resolve(handler(msg.payload || {}, sender))
          .then((result) => sendResponse({ ok: true, data: result }))
          .catch((err) =>
            sendResponse({ ok: false, error: String((err && err.message) || err) })
          );
        return true;
      };
      chrome.runtime.onMessage.addListener(listener);
      return () => chrome.runtime.onMessage.removeListener(listener);
    },

    sendToTab(tabId, type, payload = {}, timeoutMs = 5000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("messaging: tab timeout")),
          timeoutMs
        );
        chrome.tabs.sendMessage(tabId, { type, payload }, (response) => {
          clearTimeout(timer);
          const err = chrome.runtime.lastError;
          if (err) reject(new Error(err.message));
          else resolve(response);
        });
      });
    },
  };

  JournalExt.messaging = messaging;
})(typeof self !== "undefined" ? self : this);
