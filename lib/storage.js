

(function (root) {
  const JournalExt = root.JournalExt || (root.JournalExt = {});

  const DEFAULTS = {
    settings: {
      enabled: true,
      autoHighlight: true,
      theme: "auto",
      customLoginUI: true,
      journalTheme: true,
      hideAds: false,
      hideHomeworkHelp: false,
      hideTopPanel: false,
      autoRateLessons: true,
      customBackground: "",
      blur: 14,
      hiddenNav: [],
    },
    lastPage: null,
    cache: {},
    stats: { visits: 0 },
  };

  const storage = {
    DEFAULTS,

    async get(key) {
      const data = await chrome.storage.local.get(key);
      if (key === null || key === undefined) return data;
      return data[key];
    },

    async set(key, value) {
      await chrome.storage.local.set({ [key]: value });
      return value;
    },

    async remove(key) {
      await chrome.storage.local.remove(key);
    },

    async getAll() {
      return chrome.storage.local.get(null);
    },

    async getSettings() {
      const settings = await this.get("settings");
      return { ...DEFAULTS.settings, ...(settings || {}) };
    },

    async getBackground() {
      const data = await chrome.storage.local.get("backgroundMedia");
      return data.backgroundMedia || null;
    },

    async setBackground(media) {
      if (!media) {
        await chrome.storage.local.remove("backgroundMedia");
        return null;
      }
      await chrome.storage.local.set({ backgroundMedia: media });
      return media;
    },

    async setSettings(patch) {
      const current = await this.getSettings();
      const next = { ...current, ...patch };
      await this.set("settings", next);
      return next;
    },

    async reset() {
      await chrome.storage.local.clear();
      await this.applyDefaults();
      return DEFAULTS;
    },

    async applyDefaults() {
      const existing = await this.getAll();
      const toSet = {};
      for (const [k, v] of Object.entries(DEFAULTS)) {
        if (!(k in existing)) toSet[k] = v;
      }
      if (Object.keys(toSet).length) await chrome.storage.local.set(toSet);
    },

    onChanged(cb) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        cb(changes);
      });
    },
  };

  JournalExt.storage = storage;
})(typeof self !== "undefined" ? self : this);
