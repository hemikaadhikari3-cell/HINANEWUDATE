import { useMemo, useState } from 'react';
import { Activity, Code2, Monitor, Smartphone, SquareArrowOutUpRight, Tablet, X } from 'lucide-react';
import { extractCodeBlocks } from '@/components/chat/Markdown';
import CodeBlock from '@/components/chat/CodeBlock';
import { RunPipeline, statusColor, statusLabel } from '@/components/chat/RunPipeline';
import type { Message, Run } from '@/lib/types';

type Tab = 'run' | 'artifacts';
const VIEWPORTS = [
  { id: 'desktop', icon: Monitor, w: '100%' },
  { id: 'tablet', icon: Tablet, w: '768px' },
  { id: 'mobile', icon: Smartphone, w: '390px' },
] as const;

function RunView({ run }: { run: Run }) {
  const dur = ((run.endedAt ?? Date.now()) - run.startedAt) / 1000;
  const usage = [...run.events].reverse().find((e) => e.kind === 'usage');
  const plan = run.events.find((e) => e.kind === 'plan');
  const stats: [string, string][] = [
    ['Status', statusLabel[run.status]],
    ['Model', run.model],
    ['Depth', run.depth],
    ['Duration', `${dur.toFixed(2)}s`],
    ['Stream frames', String(run.chunks)],
    ['Tokens in / out', usage ? `${usage.input} / ${usage.output}` : '—'],
  ];
  return (
    <div className="space-y-6 p-4">
      <RunPipeline run={run} />
      <dl className="hairline grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-line/[0.06]">
        {stats.map(([k, v]) => (
          <div key={k} className="bg-surface px-3 py-2.5">
            <dt className="label-mono">{k}</dt>
            <dd className={`mt-0.5 font-mono text-xs ${k === 'Status' ? statusColor[run.status] : 'text-ink'}`}>{v}</dd>
          </div>
        ))}
      </dl>
      {plan?.steps?.length ? (
        <section>
          <h3 className="label-mono mb-2">Plan</h3>
          <ol className="space-y-1.5">
            {plan.steps.map((s, i) => (
              <li key={i} className="flex gap-3 text-sm text-dim">
                <span className="font-mono text-xs text-faint">{String(i + 1).padStart(2, '0')}</span>
                {s}
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      <section>
        <h3 className="label-mono mb-2">Event log</h3>
        <ol className="hairline relative space-y-3 border-l pl-4">
          {run.events.map((e, i) => (
            <li key={i} className="relative animate-fade">
              <span className={`absolute -left-[19px] top-1.5 h-1.5 w-1.5 rounded-full ${e.kind === 'error' ? 'bg-err' : e.kind === 'cancelled' || e.kind === 'partial' ? 'bg-warn' : 'bg-accent'}`} />
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-xs text-ink">{e.kind === 'stage' ? e.stage : e.kind}</span>
                <span className="font-mono text-[10px] text-faint">+{((e.at - run.startedAt) / 1000).toFixed(2)}s</span>
              </div>
              {e.detail && <p className={`mt-0.5 text-xs ${e.kind === 'error' ? 'text-err' : 'text-dim'}`}>{e.detail}</p>}
              {e.kind === 'usage' && <p className="mt-0.5 text-xs text-dim">{e.input} input · {e.output} output tokens</p>}
            </li>
          ))}
          {!run.events.length && <li className="text-xs text-faint">Waiting for the first event from the server…</li>}
        </ol>
      </section>
    </div>
  );
}

function ArtifactsView({ messages, onOpenBuild }: { messages: Message[]; onOpenBuild: (html: string, title: string) => void }) {
  const versions = useMemo(
    () =>
      messages
        .filter((m) => m.role === 'assistant' && m.run?.status !== 'running')
        .flatMap((m) => extractCodeBlocks(m.content).map((b, i) => ({ key: `${m.id}-${i}`, ...b, at: m.createdAt }))),
    [messages],
  );
  const [sel, setSel] = useState<string | null>(null);
  const [view, setView] = useState<'preview' | 'code'>('preview');
  const [vp, setVp] = useState<(typeof VIEWPORTS)[number]['id']>('desktop');
  const current = versions.find((v) => v.key === sel) ?? versions[versions.length - 1];

  if (!current)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
        <Code2 size={20} className="text-faint" />
        <p className="text-sm text-dim">No artifacts yet</p>
        <p className="max-w-[220px] text-xs text-faint">Code and web pages HINA writes in this session appear here as versions you can preview and download.</p>
      </div>
    );

  const isHtml = current.lang === 'html';
  return (
    <div className="flex h-full flex-col">
      <div className="hairline flex items-center gap-2 border-b px-3 py-2">
        <select value={current.key} onChange={(e) => setSel(e.target.value)} className="field !w-auto max-w-[160px]" aria-label="Artifact version">
          {versions.map((v, i) => (
            <option key={v.key} value={v.key} className="bg-surface">
              v{i + 1} · {v.lang || 'text'}
            </option>
          ))}
        </select>
        {isHtml && (
          <>
            <div className="flex rounded-md bg-line/[0.05] p-0.5">
              {(['preview', 'code'] as const).map((t) => (
                <button key={t} onClick={() => setView(t)} className={`rounded px-2 py-0.5 text-xs capitalize ${view === t ? 'bg-surface text-ink' : 'text-faint'}`}>
                  {t}
                </button>
              ))}
            </div>
            <button
              onClick={() => onOpenBuild(current.body, `Chat artifact v${versions.indexOf(current) + 1}`)}
              className="btn-ghost !px-1.5 !py-1 text-xs"
              title="Edit this page in HINA Build"
            >
              <SquareArrowOutUpRight size={13} /> Build
            </button>
            {view === 'preview' && (
              <div className="ml-auto flex">
                {VIEWPORTS.map(({ id, icon: I }) => (
                  <button key={id} onClick={() => setVp(id)} className={`btn-ghost !p-1.5 ${vp === id ? '!text-accent' : ''}`} aria-label={`${id} viewport`}>
                    <I size={14} />
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-auto">
        {isHtml && view === 'preview' ? (
          <div className="flex h-full justify-center bg-raised/40 p-3">
            <iframe
              title="Artifact preview"
              sandbox="allow-scripts"
              srcDoc={current.body}
              className="hairline h-full rounded-md border bg-white transition-[width] duration-[260ms] ease-out"
              style={{ width: VIEWPORTS.find((v) => v.id === vp)!.w, maxWidth: '100%' }}
            />
          </div>
        ) : (
          <div className="p-3">
            <CodeBlock code={current.body} lang={current.lang} />
          </div>
        )}
      </div>
    </div>
  );
}

interface Props {
  messages: Message[];
  runId: string | null;
  onClose: () => void;
  tab: Tab;
  setTab: (t: Tab) => void;
  onOpenBuild: (html: string, title: string) => void;
}

export default function Inspector({ messages, runId, onClose, tab, setTab, onOpenBuild }: Props) {
  const runs = messages.filter((m) => m.run).map((m) => m.run!);
  const run = runs.find((r) => r.id === runId) ?? runs[runs.length - 1];
  return (
    <aside className="flex h-full min-w-0 flex-col bg-surface" aria-label="Execution inspector">
      <div className="hairline flex items-center justify-between border-b px-2 py-1.5">
        <div className="flex">
          {([
            ['run', 'Execution', Activity],
            ['artifacts', 'Artifacts', Code2],
          ] as const).map(([id, label, I]) => (
            <button key={id} onClick={() => setTab(id)} className={`btn-ghost text-xs ${tab === id ? '!text-ink bg-line/[0.06]' : ''}`}>
              <I size={13} />
              {label}
            </button>
          ))}
        </div>
        <button className="btn-ghost !p-1.5" onClick={onClose} aria-label="Close inspector">
          <X size={14} />
        </button>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {tab === 'run' ? (
          run ? <RunView run={run} /> : <p className="p-6 text-center text-sm text-faint">Execution events will appear here once HINA starts working.</p>
        ) : (
          <ArtifactsView messages={messages} onOpenBuild={onOpenBuild} />
        )}
      </div>
    </aside>
  );
}

export type InspectorTab = Tab;
