import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function RunList() {
  const navigate = useNavigate();

  const { data: runs = [], isLoading } = useQuery({
    queryKey: ['runs'],
    queryFn: () => api.getRuns(),
  });

  const statusBadge = (status: string) => {
    switch (status) {
      case 'completed':
        return <Badge variant="default">完成</Badge>;
      case 'running':
        return <Badge variant="secondary">执行中</Badge>;
      case 'failed':
        return <Badge variant="destructive">失败</Badge>;
      case 'pending':
        return <Badge variant="outline">等待中</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const passFail = (results: { status: string }[]) => {
    const passed = results.filter((r) => r.status === 'passed').length;
    const failed = results.filter((r) => r.status === 'failed').length;
    return `${passed} / ${results.length}（失败 ${failed}）`;
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">执行历史</h1>

      {isLoading ? (
        <p className="text-muted-foreground">加载中…</p>
      ) : runs.length === 0 ? (
        <p className="text-muted-foreground">暂无执行记录</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>开始时间</TableHead>
              <TableHead>用例数</TableHead>
              <TableHead>通过率</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>耗时</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => {
              const duration = run.endTime
                ? new Date(run.endTime).getTime() - new Date(run.startTime).getTime()
                : null;
              return (
                <TableRow
                  key={run.id}
                  className="cursor-pointer"
                  onClick={() => navigate(`/runs/${run.id}`)}
                >
                  <TableCell>{new Date(run.startTime).toLocaleString()}</TableCell>
                  <TableCell>{run.caseIds.length}</TableCell>
                  <TableCell>
                    {run.results.length > 0 ? passFail(run.results) : '—'}
                  </TableCell>
                  <TableCell>{statusBadge(run.status)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {duration !== null ? `${(duration / 1000).toFixed(1)}s` : '—'}
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="text-sm text-primary">查看详情 →</span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
