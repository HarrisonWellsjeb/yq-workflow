import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { TestCase } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export function CaseList() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');

  const { data: cases = [], isLoading } = useQuery({
    queryKey: ['cases', search],
    queryFn: () => api.getCases(search ? { search } : undefined),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteCase(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  });

  const statusBadgeVariant = (status: TestCase['status']) => {
    switch (status) {
      case 'active':
        return 'default' as const;
      case 'draft':
        return 'secondary' as const;
      case 'archived':
        return 'outline' as const;
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">用例管理</h1>
        <Button onClick={() => navigate('/cases/new')}>新建用例</Button>
      </div>

      <Input
        placeholder="搜索用例名称…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="max-w-sm"
      />

      {isLoading ? (
        <p className="text-muted-foreground">加载中…</p>
      ) : cases.length === 0 ? (
        <p className="text-muted-foreground">暂无用例</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>目标 URL</TableHead>
              <TableHead>标签</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>步骤数</TableHead>
              <TableHead>更新时间</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cases.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell className="max-w-[200px] truncate text-muted-foreground">{c.targetUrl}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {c.tags.map((t) => (
                      <Badge key={t} variant="secondary">
                        {t}
                      </Badge>
                    ))}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge variant={statusBadgeVariant(c.status)}>{c.status}</Badge>
                </TableCell>
                <TableCell>{c.steps.length}</TableCell>
                <TableCell className="text-muted-foreground">
                  {new Date(c.updatedAt).toLocaleDateString()}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => navigate(`/cases/${c.id}`)}>
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-destructive"
                      onClick={() => {
                        if (confirm(`删除用例「${c.name}」？`)) deleteMutation.mutate(c.id);
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
