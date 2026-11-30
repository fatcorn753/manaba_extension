// shared/config_loader.js — 外部設定 (config.json) の読み込みとストレージ設定管理

(() => {
  const root = globalThis.ManabaExt ?? (globalThis.ManabaExt = {});

  /**
   * config.json のロードとユーザー設定の読み書きを管理するクラス
   */
  class ConfigLoader {
    static cachedConfig = null;

    /**
     * config.json を読み込む（テスト時等はカスタムフェッチを注入可能）
     * @param {{ fetchImpl?: typeof fetch, configUrl?: string }} [options]
     * @returns {Promise<object>}
     */
    static async load(options = {}) {
      if (ConfigLoader.cachedConfig && !options.forceReload) {
        return ConfigLoader.cachedConfig;
      }
      const fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
      const url = options.configUrl || root.BrowserApi.getRuntimeUrl("config.json");
      const response = await fetchImpl(url);
      if (!response.ok) {
        throw new Error(`Failed to load config.json (${response.status})`);
      }
      const parsed = await response.json();
      ConfigLoader.cachedConfig = parsed;
      return parsed;
    }

    /**
     * デフォルト設定とストレージ保存済み設定をマージして返す
     * @param {object} config
     * @returns {Promise<object>}
     */
    static async getSettings(config) {
      const storageKey = config.storageKeys.settings;
      const stored = await root.BrowserApi.storageGet(storageKey);
      return {
        ...config.defaults,
        ...(stored?.[storageKey] || {}),
      };
    }

    /**
     * 設定を部分更新して保存する
     * @param {object} config
     * @param {object} partialSettings
     * @returns {Promise<object>}
     */
    static async saveSettings(config, partialSettings) {
      const current = await ConfigLoader.getSettings(config);
      const next = {
        ...current,
        ...partialSettings,
      };
      const storageKey = config.storageKeys.settings;
      await root.BrowserApi.storageSet({ [storageKey]: next });
      return next;
    }
  }

  root.ConfigLoader = ConfigLoader;
})();
