import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

export function SuiteList() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');

  const { data: suites = [], isLoading } = useQuery({
    queryKey: ['suites'],
    queryFn: () => api.getSuites(),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      api.createSuite({
        name: newName,
        description: newDescription || undefined,
        caseIds: [],
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['suites'] });
      setDialogOpen(false);
      setNewName('');
      setNewDescription('');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteSuite(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['suites'] }),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">测试套件</h1>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button>新建套件</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>新建测试套件</DialogTitle>
              <DialogDescription>创建一个测试套件，稍后可以添加用例</DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="suiteName">名称</Label>
                <Input
                  id="suiteName"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="suiteDesc">描述</Label>
                <Textarea
                  id="suiteDesc"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  rows={2}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                onClick={() => createMutation.mutate()}
                disabled={!newName.trim() || createMutation.isPending}
              >
                创建
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground">加载中…</p>
      ) : suites.length === 0 ? (
        <p className="text-muted-foreground">暂无套件</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {suites.map((suite) => (
            <Card key={suite.id}>
              <CardHeader>
                <CardTitle className="text-base">{suite.name}</CardTitle>
                {suite.description && <CardDescription>{suite.description}</CardDescription>}
              </CardHeader>
              <CardContent>
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Badge variant="secondary">{suite.caseIds.length} 个用例</Badge>
                </div>
              </CardContent>
              <CardFooter className="justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  onClick={() => {
                    if (confirm(`删除套件「${suite.name}」？`)) deleteMutation.mutate(suite.id);
                  }}
                >
                  删除
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
