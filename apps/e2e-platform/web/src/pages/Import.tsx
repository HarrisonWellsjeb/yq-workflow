import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { ImportRequest, TestCase } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';

const SAMPLE_JSON = JSON.stringify(
  {
    source: 'openapi',
    cases: [
      {
        name: '示例用例',
        description: '从 AI 导入的测试用例',
        targetUrl: 'https://example.com',
        loginRequired: false,
        steps: [{ type: 'navigate', url: 'https://example.com' }],
        tags: [],
      },
    ],
  },
  null,
  2,
);

export function Import() {
  const queryClient = useQueryClient();
  const [source, setSource] = useState('openapi');
  const [jsonText, setJsonText] = useState('');
  const [result, setResult] = useState<{
    imported: { id: string; name: string }[];
    errors: Array<{ index: number; error: string }>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const importMutation = useMutation({
    mutationFn: (data: ImportRequest) => api.importCases(data),
    onSuccess: (res) => {
      setResult(res);
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['cases'] });
    },
    onError: (err: Error) => {
      setError(err.message);
      setResult(null);
    },
  });

  const handleImport = () => {
    setError(null);
    setResult(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      setError('JSON 格式错误，请检查');
      return;
    }

    const body: ImportRequest = {
      source,
      cases: ((parsed as { cases?: TestCase[] }).cases ?? []) as ImportRequest['cases'],
    };

    importMutation.mutate(body);
  };

  const fillSample = () => setJsonText(SAMPLE_JSON);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">导入用例</h1>

      <div className="space-y-1.5">
        <Label htmlFor="source">来源</Label>
        <input
          id="source"
          type="text"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          className="w-48 rounded-md border bg-transparent px-3 py-2 text-sm"
        />
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label htmlFor="json">用例 JSON</Label>
          <Button variant="ghost" size="sm" onClick={fillSample}>
            填充示例
          </Button>
        </div>
        <Textarea
          id="json"
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          placeholder='{ "cases": [...] }'
          rows={16}
          className="font-mono text-xs"
        />
      </div>

      <Button onClick={handleImport} disabled={!jsonText.trim() || importMutation.isPending}>
        {importMutation.isPending ? '导入中…' : '确认导入'}
      </Button>

      {error && (
        <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</div>
      )}

      {result && (
        <div className="space-y-3 rounded-md border p-4">
          <div className="flex items-center gap-2">
            <Badge variant="default">成功 {result.imported.length}</Badge>
            {result.errors.length > 0 && (
              <Badge variant="destructive">失败 {result.errors.length}</Badge>
            )}
          </div>

          {result.imported.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-medium">已导入用例：</p>
              <ul className="space-y-1 text-sm text-muted-foreground">
                {result.imported.map((c) => (
                  <li key={c.id}>• {c.name}</li>
                ))}
              </ul>
            </div>
          )}

          {result.errors.length > 0 && (
            <div>
              <p className="mb-1 text-sm font-medium text-destructive">导入错误：</p>
              <ul className="space-y-1 text-sm text-destructive">
                {result.errors.map((e, i) => (
                  <li key={i}>
                    • 第 {e.index + 1} 条：{e.error}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
