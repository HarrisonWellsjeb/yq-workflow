import { loadSecrets, type SecretsConfig } from '../config'

/** Teambition Open API 固定前缀。 */
export const API_BASE = 'https://open.teambition.com/api'

/**
 * 取当前 teambition 凭证（每次调用解析，受 env/全局文件影响）。
 * @returns teambition 段凭证
 */
export function getTeambitionCredentials(): SecretsConfig['teambition'] {
  return loadSecrets().secrets.teambition
}
