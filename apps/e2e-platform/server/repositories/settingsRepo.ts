import type { Database } from 'better-sqlite3';
import type { AppConfig } from '../../shared/types';

const DEFAULT_CONFIG: AppConfig = {
  defaultRunConfig: {
    headless: true,
    viewport: { width: 1280, height: 800 },
    timeoutMs: 60000,
  },
  targetUrls: [],
};

/**
 * Key-value settings repository.
 */
export const createSettingsRepo = (db: Database) => ({
  getConfig(): AppConfig {
    const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get('config') as
      | { value: string }
      | undefined;
    if (!row) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...(JSON.parse(row.value) as Partial<AppConfig>) };
  },

  saveConfig(config: AppConfig): AppConfig {
    db.prepare(
      `INSERT INTO app_settings (key, value) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(JSON.stringify(config));
    return this.getConfig();
  },
});
