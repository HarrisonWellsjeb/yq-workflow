export interface EnvConfig {
  port: number;
  dbPath: string;
  dataDir: string;
  midsceneModelApiKey?: string;
  midsceneModelName?: string;
  midsceneModelBaseUrl?: string;
  midsceneModelFamily?: string;
}

/**
 * Load environment configuration.
 */
export const loadEnv = (): EnvConfig => {
  const dataDir = process.env['E2E_DATA_DIR'] ?? './data';
  return {
    port: parseInt(process.env['PORT'] ?? '3001', 10),
    dbPath: process.env['E2E_DB_PATH'] ?? `${dataDir}/e2e-platform.db`,
    dataDir,
    midsceneModelApiKey: process.env['MIDSCENE_MODEL_API_KEY'],
    midsceneModelName: process.env['MIDSCENE_MODEL_NAME'],
    midsceneModelBaseUrl: process.env['MIDSCENE_MODEL_BASE_URL'],
    midsceneModelFamily: process.env['MIDSCENE_MODEL_FAMILY'],
  };
};
