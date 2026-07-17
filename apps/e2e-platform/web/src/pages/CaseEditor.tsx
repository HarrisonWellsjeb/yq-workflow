import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { TestCase, TestStep, StepType } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

const STEP_TYPES: StepType[] = [
  'navigate',
  'aiAct',
  'aiTap',
  'aiInput',
  'aiAssert',
  'aiQuery',
  'aiBoolean',
  'aiScroll',
  'aiKeyboardPress',
  'aiHover',
  'wait',
];

function genId() {
  return `step-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function newStep(type: StepType): TestStep {
  return { id: genId(), type };
}

function stepSummary(step: TestStep): string {
  switch (step.type) {
    case 'navigate':
      return step.url ?? '(未设置 URL)';
    case 'aiAct':
      return step.prompt ?? '(未设置操作)';
    case 'aiTap':
    case 'aiHover':
    case 'aiScroll':
      return step.target ?? '(未设置目标)';
    case 'aiInput':
      return `${step.target ?? '?'} ← ${step.value ?? '?'}`;
    case 'aiKeyboardPress':
      return `${step.target ?? '?'} ⌨ ${step.value ?? '?'}`;
    case 'aiAssert':
    case 'aiBoolean':
      return step.assertion ?? '(未设置断言)';
    case 'aiQuery':
      return step.prompt ?? '(未设置查询)';
    case 'wait':
      return `${step.durationMs ?? 0}ms`;
    default:
      return '';
  }
}

export function CaseEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isNew = id === 'new';

  const { data: existingCase } = useQuery({
    queryKey: ['case', id],
    queryFn: () => api.getCase(id!),
    enabled: !isNew && !!id,
  });

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [loginRequired, setLoginRequired] = useState(false);
  const [tagsInput, setTagsInput] = useState('');
  const [steps, setSteps] = useState<TestStep[]>([]);
  const [loginSteps, setLoginSteps] = useState<TestStep[]>([]);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [editingLoginSteps, setEditingLoginSteps] = useState(false);

  useEffect(() => {
    if (existingCase) {
      setName(existingCase.name);
      setDescription(existingCase.description ?? '');
      setTargetUrl(existingCase.targetUrl);
      setLoginRequired(existingCase.loginRequired);
      setTagsInput(existingCase.tags.join(', '));
      setSteps(existingCase.steps);
      setLoginSteps(existingCase.loginSteps ?? []);
    }
  }, [existingCase]);

  const activeSteps = editingLoginSteps ? loginSteps : steps;
  const setActiveSteps = editingLoginSteps ? setLoginSteps : setSteps;
  const selectedStep = activeSteps.find((s) => s.id === selectedStepId) ?? null;

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name,
        description: description || undefined,
        targetUrl,
        loginRequired,
        loginSteps: loginRequired ? loginSteps : undefined,
        steps,
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        status: existingCase?.status ?? ('draft' as const),
      };
      if (isNew) {
        return api.createCase(payload);
      }
      return api.updateCase(id!, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cases'] });
      queryClient.invalidateQueries({ queryKey: ['case', id] });
      navigate('/cases');
    },
  });

  const updateStep = (stepId: string, patch: Partial<TestStep>) => {
    setActiveSteps((prev) => prev.map((s) => (s.id === stepId ? { ...s, ...patch } : s)));
  };

  const addStep = (type: StepType) => {
    const step = newStep(type);
    setActiveSteps((prev) => [...prev, step]);
    setSelectedStepId(step.id);
  };

  const removeStep = (stepId: string) => {
    setActiveSteps((prev) => prev.filter((s) => s.id !== stepId));
    if (selectedStepId === stepId) setSelectedStepId(null);
  };

  const moveStep = (index: number, dir: -1 | 1) => {
    const newIndex = index + dir;
    if (newIndex < 0 || newIndex >= activeSteps.length) return;
    setActiveSteps((prev) => {
      const arr = [...prev];
      [arr[index], arr[newIndex]] = [arr[newIndex], arr[index]];
      return arr;
    });
  };

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{isNew ? '新建用例' : '编辑用例'}</h1>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => navigate('/cases')}>
            取消
          </Button>
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? '保存中…' : '保存'}
          </Button>
        </div>
      </div>

      {/* Top-level fields */}
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="name">用例名称</Label>
          <Input id="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="targetUrl">目标 URL</Label>
          <Input
            id="targetUrl"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="https://…"
          />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="description">描述</Label>
          <Textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={2}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tags">标签（逗号分隔）</Label>
          <Input id="tags" value={tagsInput} onChange={(e) => setTagsInput(e.target.value)} />
        </div>
        <div className="flex items-end gap-3">
          <Switch
            id="loginRequired"
            checked={loginRequired}
            onCheckedChange={setLoginRequired}
          />
          <Label htmlFor="loginRequired">需要登录</Label>
        </div>
      </div>

      {/* Tabs: steps / login steps / JSON */}
      <Tabs defaultValue="steps" className="flex-1 overflow-hidden">
        <TabsList>
          <TabsTrigger value="steps" onClick={() => setEditingLoginSteps(false)}>
            测试步骤 ({steps.length})
          </TabsTrigger>
          {loginRequired && (
            <TabsTrigger value="loginSteps" onClick={() => setEditingLoginSteps(true)}>
              登录步骤 ({loginSteps.length})
            </TabsTrigger>
          )}
          <TabsTrigger value="json">JSON</TabsTrigger>
        </TabsList>

        {/* Step editor (visual) */}
        <TabsContent value="steps" className="flex flex-1 gap-4 overflow-hidden">
          <StepEditorPanel
            steps={activeSteps}
            selectedStep={selectedStep}
            selectedStepId={selectedStepId}
            onSelect={setSelectedStepId}
            onAdd={addStep}
            onRemove={removeStep}
            onMove={moveStep}
            onUpdate={updateStep}
          />
        </TabsContent>

        {loginRequired && (
          <TabsContent value="loginSteps" className="flex flex-1 gap-4 overflow-hidden">
            <StepEditorPanel
              steps={activeSteps}
              selectedStep={selectedStep}
              selectedStepId={selectedStepId}
              onSelect={setSelectedStepId}
              onAdd={addStep}
              onRemove={removeStep}
              onMove={moveStep}
              onUpdate={updateStep}
            />
          </TabsContent>
        )}

        {/* JSON view */}
        <TabsContent value="json">
          <pre className="max-h-[400px] overflow-auto rounded-md bg-muted/50 p-4 text-xs">
            {JSON.stringify(
              {
                name,
                description: description || undefined,
                targetUrl,
                loginRequired,
                loginSteps: loginRequired ? loginSteps : undefined,
                steps,
                tags: tagsInput.split(',').map((t) => t.trim()).filter(Boolean),
              },
              null,
              2,
            )}
          </pre>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** Step editor — left list + right form */
function StepEditorPanel({
  steps,
  selectedStep,
  selectedStepId,
  onSelect,
  onAdd,
  onRemove,
  onMove,
  onUpdate,
}: {
  steps: TestStep[];
  selectedStep: TestStep | null;
  selectedStepId: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (type: StepType) => void;
  onRemove: (id: string) => void;
  onMove: (index: number, dir: -1 | 1) => void;
  onUpdate: (id: string, patch: Partial<TestStep>) => void;
}) {
  return (
    <div className="flex flex-1 gap-4 overflow-hidden">
      {/* Left: step list */}
      <div className="flex w-72 flex-col gap-2 overflow-auto">
        <select
          className="rounded-md border bg-background px-3 py-2 text-sm"
          value=""
          onChange={(e) => {
            if (e.target.value) onAdd(e.target.value as StepType);
            e.target.value = '';
          }}
        >
          <option value="">+ 添加步骤…</option>
          {STEP_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        {steps.length === 0 && <p className="text-sm text-muted-foreground">暂无步骤</p>}

        {steps.map((step, i) => (
          <div
            key={step.id}
            className={cn(
              'group flex cursor-pointer items-start gap-2 rounded-md border p-2 text-sm transition-colors',
              selectedStepId === step.id ? 'border-primary bg-accent' : 'hover:bg-accent/50',
            )}
            onClick={() => onSelect(step.id)}
          >
            <div className="flex flex-col">
              <button
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(i, -1);
                }}
              >
                ▲
              </button>
              <button
                className="text-xs text-muted-foreground hover:text-foreground"
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(i, 1);
                }}
              >
                ▼
              </button>
            </div>
            <div className="flex-1 overflow-hidden">
              <div className="flex items-center gap-1">
                <Badge variant="outline" className="text-[10px]">
                  {i + 1}
                </Badge>
                <span className="font-mono text-xs">{step.type}</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{stepSummary(step)}</p>
            </div>
            <button
              className="text-xs text-muted-foreground opacity-0 hover:text-destructive group-hover:opacity-100"
              onClick={(e) => {
                e.stopPropagation();
                onRemove(step.id);
              }}
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      {/* Right: step detail form */}
      <div className="flex-1 overflow-auto rounded-md border p-4">
        {selectedStep ? (
          <StepDetailForm step={selectedStep} onUpdate={(patch) => onUpdate(selectedStep.id, patch)} />
        ) : (
          <p className="text-sm text-muted-foreground">选择左侧步骤进行编辑，或添加新步骤</p>
        )}
      </div>
    </div>
  );
}

/** Dynamic form based on step type */
function StepDetailForm({ step, onUpdate }: { step: TestStep; onUpdate: (patch: Partial<TestStep>) => void }) {
  const showTarget = ['aiTap', 'aiInput', 'aiScroll', 'aiHover', 'aiKeyboardPress'].includes(step.type);
  const showValue = ['aiInput', 'aiKeyboardPress'].includes(step.type);
  const showPrompt = step.type === 'aiAct' || step.type === 'aiQuery';
  const showAssertion = step.type === 'aiAssert' || step.type === 'aiBoolean';
  const showUrl = step.type === 'navigate';
  const showDuration = step.type === 'wait';

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label>步骤类型</Label>
        <Badge>{step.type}</Badge>
      </div>

      {showUrl && (
        <div className="space-y-1.5">
          <Label htmlFor="url">URL</Label>
          <Input
            id="url"
            value={step.url ?? ''}
            onChange={(e) => onUpdate({ url: e.target.value })}
            placeholder="https://…"
          />
        </div>
      )}

      {showPrompt && (
        <div className="space-y-1.5">
          <Label htmlFor="prompt">
            {step.type === 'aiAct' ? '操作描述' : '查询描述'}
          </Label>
          <Textarea
            id="prompt"
            value={step.prompt ?? ''}
            onChange={(e) => onUpdate({ prompt: e.target.value })}
            rows={3}
          />
        </div>
      )}

      {showTarget && (
        <div className="space-y-1.5">
          <Label htmlFor="target">目标元素描述</Label>
          <Input
            id="target"
            value={step.target ?? ''}
            onChange={(e) => onUpdate({ target: e.target.value })}
            placeholder="自然语言描述，如「搜索框」"
          />
        </div>
      )}

      {showValue && (
        <div className="space-y-1.5">
          <Label htmlFor="value">
            {step.type === 'aiInput' ? '输入值' : '按键名称'}
          </Label>
          <Input
            id="value"
            value={step.value ?? ''}
            onChange={(e) => onUpdate({ value: e.target.value })}
          />
        </div>
      )}

      {showAssertion && (
        <div className="space-y-1.5">
          <Label htmlFor="assertion">断言描述</Label>
          <Textarea
            id="assertion"
            value={step.assertion ?? ''}
            onChange={(e) => onUpdate({ assertion: e.target.value })}
            rows={2}
          />
        </div>
      )}

      {showDuration && (
        <div className="space-y-1.5">
          <Label htmlFor="durationMs">等待时间（毫秒）</Label>
          <Input
            id="durationMs"
            type="number"
            value={step.durationMs ?? 1000}
            onChange={(e) => onUpdate({ durationMs: Number(e.target.value) })}
          />
        </div>
      )}
    </div>
  );
}
