import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { CaseRunResult, StepRunResult } from '@/lib/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function RunDetail() {
  const { id } = useParams<{ id: string }>();
  const [zoomScreenshot, setZoomScreenshot] = useState<string | null>(null);

  const { data: run, isLoading } = useQuery({
    queryKey: ['run', id],
    queryFn: () => api.getRun(id!),
    enabled: !!id,
  });

  if (isLoading) return <p className="text-muted-foreground">加载中…</p>;
  if (!run) return <p className="text-muted-foreground">未找到执行记录</p>;

  const passed = run.results.filter((r) => r.status === 'passed').length;
  const failed = run.results.filter((r) => r.status === 'failed').length;
  const skipped = run.results.filter((r) => r.status === 'skipped').length;
  const duration = run.endTime
    ? new Date(run.endTime).getTime() - new Date(run.startTime).getTime()
    : null;

  return (
    <div className="space-y-4">
      {/* Summary */}
      <div className="flex items-center gap-4">
        <h1 className="text-xl font-semibold">执行详情</h1>
        <Badge variant="outline">{run.status}</Badge>
      </div>

      <div className="grid grid-cols-4 gap-4">
        <SummaryCard label="用例总数" value={run.caseIds.length} />
        <SummaryCard label="通过" value={passed} className="text-green-600" />
        <SummaryCard label="失败" value={failed} className="text-red-600" />
        <SummaryCard
          label="总耗时"
          value={duration !== null ? `${(duration / 1000).toFixed(1)}s` : '—'}
        />
      </div>

      {skipped > 0 && <p className="text-sm text-muted-foreground">跳过 {skipped} 个用例</p>}

      {/* Case results timeline */}
      <div className="space-y-3">
        {run.results.map((result) => (
          <CaseResultItem
            key={result.caseId}
            result={result}
            runId={run.id}
            onScreenshotClick={setZoomScreenshot}
          />
        ))}
        {run.results.length === 0 && (
          <p className="text-muted-foreground">暂无执行结果（执行可能仍在进行中）</p>
        )}
      </div>

      {/* Screenshot zoom dialog */}
      <Dialog open={!!zoomScreenshot} onOpenChange={(open) => !open && setZoomScreenshot(null)}>
        <DialogContent className="max-w-4xl">
          <DialogTitle>截图预览</DialogTitle>
          <DialogDescription>点击区域外关闭</DialogDescription>
          {zoomScreenshot && (
            <img
              src={`data:image/png;base64,${zoomScreenshot}`}
              alt="Screenshot"
              className="w-full rounded-md border"
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  className,
}: {
  label: string;
  value: string | number;
  className?: string;
}) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn('text-2xl font-semibold', className)}>{value}</p>
    </div>
  );
}

function CaseResultItem({
  result,
  runId,
  onScreenshotClick,
}: {
  result: CaseRunResult;
  runId: string;
  onScreenshotClick: (base64: string) => void;
}) {
  const [expanded, setExpanded] = useState(result.status === 'failed');

  const statusColor =
    result.status === 'passed'
      ? 'text-green-600'
      : result.status === 'failed'
        ? 'text-red-600'
        : 'text-muted-foreground';

  return (
    <div className="rounded-lg border">
      <div
        className="flex cursor-pointer items-center justify-between p-3"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-3">
          <span className="text-sm">{expanded ? '▼' : '▶'}</span>
          <span className="font-medium">{result.caseName}</span>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">{(result.durationMs / 1000).toFixed(1)}s</span>
          <span className={statusColor}>{result.status}</span>
        </div>
      </div>

      {expanded && (
        <div className="space-y-2 border-t px-3 py-2">
          {result.errorMessage && (
            <div className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">
              {result.errorMessage}
            </div>
          )}

          {result.stepResults.map((step, i) => (
            <StepResultRow
              key={step.stepId ?? i}
              index={i}
              step={step}
              onScreenshotClick={onScreenshotClick}
            />
          ))}

          {result.midsceneReportPath && (
            <a
              href={`/api/runs/${runId}/report`}
              target="_blank"
              rel="noreferrer"
              className="inline-block"
            >
              <Button variant="outline" size="sm">
                查看 Midscene 完整报告 ↗
              </Button>
            </a>
          )}
        </div>
      )}
    </div>
  );
}

function StepResultRow({
  index,
  step,
  onScreenshotClick,
}: {
  index: number;
  step: StepRunResult;
  onScreenshotClick: (base64: string) => void;
}) {
  const statusIcon = step.status === 'passed' ? '✓' : step.status === 'failed' ? '✗' : '—';

  return (
    <div className="flex items-center gap-3 rounded-md bg-muted/30 p-2 text-sm">
      <span className="w-6 text-center font-mono text-xs">{index + 1}</span>
      <span
        className={
          step.status === 'passed'
            ? 'text-green-600'
            : step.status === 'failed'
              ? 'text-red-600'
              : 'text-muted-foreground'
        }
      >
        {statusIcon}
      </span>

      {step.screenshotBase64 && (
        <img
          src={`data:image/png;base64,${step.screenshotBase64}`}
          alt={`Step ${index + 1} screenshot`}
          className="h-12 w-20 cursor-pointer rounded border object-cover"
          onClick={(e) => {
            e.stopPropagation();
            onScreenshotClick(step.screenshotBase64!);
          }}
        />
      )}

      {step.aiResponse && (
        <span className="flex-1 truncate text-muted-foreground" title={step.aiResponse}>
          AI: {step.aiResponse}
        </span>
      )}

      {step.errorMessage && <span className="flex-1 truncate text-destructive">{step.errorMessage}</span>}

      {!step.aiResponse && !step.errorMessage && <span className="flex-1" />}
    </div>
  );
}
