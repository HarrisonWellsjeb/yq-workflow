import type { TestCase, TestSuite, TestRun, AppConfig, ImportRequest } from './types';

const api = {
  async getCases(params?: { tag?: string; status?: string; search?: string }): Promise<TestCase[]> {
    const query = new URLSearchParams();
    if (params?.tag) query.set('tag', params.tag);
    if (params?.status) query.set('status', params.status);
    if (params?.search) query.set('search', params.search);
    return (await fetch(`/api/cases?${query}`)).json();
  },
  async getCase(id: string): Promise<TestCase> {
    return (await fetch(`/api/cases/${id}`)).json();
  },
  async createCase(data: Omit<TestCase, 'id' | 'createdAt' | 'updatedAt'>): Promise<TestCase> {
    return (
      await fetch('/api/cases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    ).json();
  },
  async updateCase(id: string, data: Partial<Omit<TestCase, 'id' | 'createdAt'>>): Promise<TestCase> {
    return (
      await fetch(`/api/cases/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    ).json();
  },
  async deleteCase(id: string): Promise<void> {
    await fetch(`/api/cases/${id}`, { method: 'DELETE' });
  },
  async getSuites(): Promise<TestSuite[]> {
    return (await fetch('/api/suites')).json();
  },
  async createSuite(data: Omit<TestSuite, 'id' | 'createdAt' | 'updatedAt'>): Promise<TestSuite> {
    return (
      await fetch('/api/suites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    ).json();
  },
  async updateSuite(id: string, data: Partial<Omit<TestSuite, 'id' | 'createdAt'>>): Promise<TestSuite> {
    return (
      await fetch(`/api/suites/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    ).json();
  },
  async deleteSuite(id: string): Promise<void> {
    await fetch(`/api/suites/${id}`, { method: 'DELETE' });
  },
  async getRuns(): Promise<TestRun[]> {
    return (await fetch('/api/runs')).json();
  },
  async getRun(id: string): Promise<TestRun> {
    return (await fetch(`/api/runs/${id}`)).json();
  },
  async createRun(caseIds: string[], config?: Record<string, unknown>): Promise<TestRun> {
    return (
      await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseIds, config }),
      })
    ).json();
  },
  subscribeRunStream(runId: string, onEvent: (event: string, data: unknown) => void): EventSource {
    const es = new EventSource(`/api/runs/${runId}/stream`);
    es.addEventListener('run:start', (e) => onEvent('run:start', JSON.parse((e as MessageEvent).data)));
    es.addEventListener('run:progress', (e) => onEvent('run:progress', JSON.parse((e as MessageEvent).data)));
    es.addEventListener('run:end', (e) => onEvent('run:end', JSON.parse((e as MessageEvent).data)));
    return es;
  },
  async importCases(
    data: ImportRequest,
  ): Promise<{ imported: TestCase[]; errors: Array<{ index: number; error: string }> }> {
    return (
      await fetch('/api/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
    ).json();
  },
  async getConfig(): Promise<AppConfig> {
    return (await fetch('/api/config')).json();
  },
  async saveConfig(config: AppConfig): Promise<AppConfig> {
    return (
      await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      })
    ).json();
  },
};

export { api };
