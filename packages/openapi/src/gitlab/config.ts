import { loadSecrets } from '../config'

const DEFAULT_API_BASE = 'http://10.0.0.110/api/v4'

export interface GitlabConfig {
  API_BASE: string
  TOKEN: string
}

/**
 * 取当前 gitlab 配置。
 * API_BASE 可被本地凭证覆盖（gitlab.API_BASE），缺省回退内网默认地址；
 * TOKEN 从凭证 gitlab 段读取。
 */
export function getGitlabConfig(): GitlabConfig {
  const { gitlab } = loadSecrets().secrets
  return {
    API_BASE: gitlab.API_BASE || DEFAULT_API_BASE,
    TOKEN: gitlab.TOKEN,
  }
}
