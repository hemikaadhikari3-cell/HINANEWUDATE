import { useCallback, useEffect, useRef, useState } from 'react';
import { executeWorkflow, isWorkflow, type StepResult, type Workflow } from '@/canvas/workflow';
import { workflowAi } from '@/lib/agent';
import { load, save } from '@/lib/storage';
import { supabase } from '@/lib/supabase';

export const WORKFLOW_KEY = 'hina.canvas';
const LAST_KEY = 'hina.canvas.lastScheduled';

export type RunStatus = 'running' | 'success' | 'error' | 'cancelled';
export interface WorkflowRun {
  id: string;
  workflow: string;
  trigger: 'manual' | 'schedule';
  status: RunStatus;
  steps: StepResult[];
  started_at: string;
  finished_at: string | null;
}

const clip = (s: StepResult): StepResult => ({ ...s, output: s.output?.slice(0, 4000) });

/** Executes Canvas workflows independently of which workspace is on screen, and keeps run history. */
export function useWorkflowRunner(model: string, aiReady: boolean) {
  const [run, setRun] = useState<WorkflowRun | null>(null);
  const [history, setHistory] = useState<WorkflowRun[]>([]);
  const [historyError, setHistoryError] = useState('');
  const ctrl = useRef<AbortController | null>(null);
  const cfg = useRef({ model, aiReady });
  cfg.current = { model, aiReady };

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from('canvas_runs').select('id, workflow, trigger, status, steps, started_at, finished_at').order('started_at', { ascending: false }).limit(30);
    if (error) {
      setHistoryError('Run history could not be loaded. Workflows still run, but past runs are not shown.');
      return;
    }
    setHistoryError('');
    setHistory((data ?? []) as WorkflowRun[]);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const start = useCallback(
    async (wf: Workflow, trigger: 'manual' | 'schedule') => {
      if (ctrl.current) return;
      const ac = new AbortController();
      ctrl.current = ac;
      const started_at = new Date().toISOString();
      const steps = new Map<string, StepResult>();
      let current: WorkflowRun = { id: `local-${Date.now()}`, workflow: wf.name, trigger, status: 'running', steps: [], started_at, finished_at: null };
      setRun(current);

      const ins = await supabase.from('canvas_runs').insert({ workflow: wf.name, trigger, status: 'running', started_at }).select('id').maybeSingle();
      const rowId = ins.data?.id as string | undefined;
      if (rowId) current = { ...current, id: rowId };

      const push = (patch: Partial<WorkflowRun>) => {
        current = { ...current, ...patch };
        setRun(current);
      };

      let status: RunStatus;
      try {
        status = await executeWorkflow(wf, {
          signal: ac.signal,
          ai: (prompt, input, signal) => {
            if (!cfg.current.aiReady) return Promise.reject(new Error('No AI provider is connected, so AI steps cannot run yet.'));
            return workflowAi(prompt, input, cfg.current.model, signal);
          },
          onStep: (s) => {
            steps.set(s.id, s);
            push({ steps: [...steps.values()] });
          },
        });
      } catch (e) {
        status = 'error';
        steps.set('_workflow', { id: '_workflow', title: 'Workflow', kind: 'trigger', status: 'error', error: (e as Error).message });
        push({ steps: [...steps.values()] });
      }
      const finished_at = new Date().toISOString();
      push({ status, finished_at });
      ctrl.current = null;
      if (rowId) {
        await supabase.from('canvas_runs').update({ status, finished_at, steps: current.steps.map(clip) }).eq('id', rowId);
        refresh();
      }
    },
    [refresh],
  );

  const cancel = useCallback(() => ctrl.current?.abort(), []);

  const deleteRun = useCallback(async (id: string) => {
    setHistory((h) => h.filter((r) => r.id !== id));
    const { error } = await supabase.from('canvas_runs').delete().eq('id', id);
    if (error) {
      setHistoryError('That run could not be deleted. Try again.');
      refresh();
    }
  }, [refresh]);

  useEffect(() => {
    const tick = () => {
      const wf = load<unknown>(WORKFLOW_KEY, null);
      if (!isWorkflow(wf) || ctrl.current) return;
      const mins = wf.nodes.filter((n) => n.kind === 'trigger' && n.config.mode === 'schedule').map((n) => Math.max(1, Number(n.config.every) || 15));
      if (!mins.length) return;
      const last = load<number>(LAST_KEY, 0);
      if (!last) return save(LAST_KEY, Date.now());
      if (Date.now() - last < Math.min(...mins) * 60_000) return;
      save(LAST_KEY, Date.now());
      start(wf, 'schedule');
    };
    const id = setInterval(tick, 20_000);
    return () => clearInterval(id);
  }, [start]);

  return { run, history, historyError, start, cancel, deleteRun, running: run?.status === 'running' };
}

export type WorkflowRunner = ReturnType<typeof useWorkflowRunner>;
