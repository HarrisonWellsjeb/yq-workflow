import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { AppConfig } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';

export function Settings() {
  const queryClient = useQueryClient();
  const { data: config } = useQuery({
    queryKey: ['config'],
    queryFn: () => api.getConfig(),
  });

  const [headless, setHeadless] = useState(true);
  const [viewportWidth, setViewportWidth] = useState(1280);
  const [viewportHeight, setViewportHeight] = useState(720);
  const [timeoutMs, setTimeoutMs] = useState(60_000);
  const [aiModel, setAiModel] = useState('');
  const [targetUrls, setTargetUrls] = useState('');

  useEffect(() => {
    if (config) {
      setHeadless(config.defaultRunConfig.headless);
      setViewportWidth(config.defaultRunConfig.viewport.width);
      setViewportHeight(config.defaultRunConfig.viewport.height);
      setTimeoutMs(config.defaultRunConfig.timeoutMs);
      setAiModel(config.defaultRunConfig.aiModel ?? '');
      setTargetUrls(config.targetUrls.join('\n'));
    }
  }, [config]);

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: AppConfig = {
        defaultRunConfig: {
          headless,
          viewport: { width: viewportWidth, height: viewportHeight },
          timeoutMs,
          aiModel: aiModel || undefined,
        },
        targetUrls: targetUrls
          .split('\n')
          .map((u) => u.trim())
          .filter(Boolean),
      };
      return api.saveConfig(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['config'] });
    },
  });

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-xl font-semibold">设置</h1>

      {/* Default run config */}
      <div className="space-y-4 rounded-lg border p-4">
        <h2 className="font-medium">默认执行配置</h2>

        <div className="flex items-center gap-3">
          <Switch id="headless" checked={headless} onCheckedChange={setHeadless} />
          <Label htmlFor="headless">Headless 模式</Label>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="viewportWidth">视口宽度</Label>
            <Input
              id="viewportWidth"
              type="number"
              value={viewportWidth}
              onChange={(e) => setViewportWidth(Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="viewportHeight">视口高度</Label>
            <Input
              id="viewportHeight"
              type="number"
              value={viewportHeight}
              onChange={(e) => setViewportHeight(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="timeoutMs">超时时间（毫秒）</Label>
          <Input
            id="timeoutMs"
            type="number"
            value={timeoutMs}
            onChange={(e) => setTimeoutMs(Number(e.target.value))}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="aiModel">AI 模型（可选）</Label>
          <Input
            id="aiModel"
            value={aiModel}
            onChange={(e) => setAiModel(e.target.value)}
            placeholder="如 gpt-4o、qwen-vl-max"
          />
        </div>
      </div>

      {/* Target URLs */}
      <div className="space-y-1.5 rounded-lg border p-4">
        <Label htmlFor="targetUrls">目标 URL 列表（每行一个）</Label>
        <textarea
          id="targetUrls"
          value={targetUrls}
          onChange={(e) => setTargetUrls(e.target.value)}
          rows={4}
          placeholder="https://app.example.com"
          className="w-full rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
        />
      </div>

      <div className="flex items-center gap-3">
        <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
          {saveMutation.isPending ? '保存中…' : '保存配置'}
        </Button>
        {saveMutation.isSuccess && (
          <span className="text-sm text-green-600">已保存</span>
        )}
      </div>
    </div>
  );
}
