import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, PanelRight } from 'lucide-react';
import Composer from '@/components/chat/Composer';
import Inspector, { type InspectorTab } from '@/components/chat/Inspector';
import MessageItem from '@/components/chat/MessageItem';
import { extractCodeBlocks } from '@/components/chat/Markdown';
import type { ConversationsApi } from '@/hooks/useConversations';
import type { ProviderStatus } from '@/lib/agent';
import { load, save } from '@/lib/storage';
import type { Attachment, Depth } from '@/lib/types';

const SUGGESTIONS = [
  { k: 'Motion', t: 'Animate "SIGNAL LOST" as a kinetic title with sharp katana slices' },
  { k: 'Build', t: 'Build a single-page landing site for a film festival, in one HTML file' },
  { k: 'Cinema', t: 'Write a 6-shot storyboard for a 20 second perfume ad, with lens and lighting per shot' },
  { k: 'Data', t: 'Compare spring vs bezier easing for UI motion in a table and a chart' },
];

interface Props {
  api: ConversationsApi;
  provider: ProviderStatus;
  onOpenMotion: (title: string, spec?: unknown) => void;
  onOpenCinema: (brief: string, storyboard?: unknown) => void;
  onOpenBuild: (html: string, title: string) => void;
  onToggleTheme: () => void;
  model: string;
  setModel: (id: string) => void;
}

export default function ChatWorkspace({ api, provider, onOpenMotion, onOpenCinema, onOpenBuild, onToggleTheme, model, setModel }: Props) {
  const [depth, setDepth] = useState<Depth>(() => load<Depth>('hina.depth', 'balanced'));
  const [agent, setAgent] = useState(() => load('hina.agentMode', true));
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [tab, setTab] = useState<InspectorTab>('run');
  const [runId, setRunId] = useState<string | null>(null);
  const [width, setWidth] = useState(() => load('hina.inspectorWidth', 400));
  const [seed, setSeed] = useState<{ text: string; n: number }>();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const messages = api.active?.messages ?? [];
  const streaming = api.streamingId != null;

  useEffect(() => {
    save('hina.depth', depth);
  }, [depth]);

  useEffect(() => {
    save('hina.agentMode', agent);
  }, [agent]);

  useEffect(() => {
    if (streaming && window.innerWidth >= 1100) {
      setInspectorOpen(true);
      setTab('run');
      setRunId(null);
    }
  }, [streaming]);

  const lastMsg = messages[messages.length - 1];
  useEffect(() => {
    if (!streaming && lastMsg?.role === 'assistant' && extractCodeBlocks(lastMsg.content).some((b) => b.lang === 'html')) {
      setInspectorOpen(true);
      setTab('artifacts');
    }
  }, [streaming, lastMsg?.id, lastMsg?.role, lastMsg?.content]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lastMsg?.content, messages.length]);

  const onCommand = useCallback(
    (id: string, arg: string) => {
      if (id === 'motion') onOpenMotion(arg.trim() || 'HINA');
      else if (id === 'cinema') onOpenCinema(arg.trim());
      else if (id === 'deep' || id === 'balanced' || id === 'fast') setDepth(id);
      else if (id === 'new') api.newConversation();
      else if (id === 'theme') onToggleTheme();
    },
    [api, onOpenMotion, onOpenCinema, onToggleTheme],
  );

  const startResize = (e: React.PointerEvent) => {
    const startX = e.clientX;
    const startW = width;
    const move = (ev: PointerEvent) => setWidth(Math.min(720, Math.max(300, startW - (ev.clientX - startX))));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setWidth((w) => (save('hina.inspectorWidth', w), w));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const composer = (large: boolean) => (
    <Composer
      large={large}
      seed={seed}
      streaming={streaming}
      provider={provider}
      model={model}
      setModel={setModel}
      depth={depth}
      setDepth={setDepth}
      agent={agent}
      setAgent={setAgent}
      onSend={(t: string, a: Attachment[]) => api.send(t, a, model, depth, agent)}
      onCommand={onCommand}
      onStop={api.stop}
    />
  );

  const banner =
    provider.state === 'not_configured' || provider.state === 'unreachable' || provider.state === 'key_rejected' ? (
      <div className="mb-3 flex items-start gap-3 rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3 text-sm">
        <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warn" />
        <div>
          <div className="font-medium text-ink">
            {provider.state === 'not_configured' ? 'No AI provider connected' : provider.state === 'key_rejected' ? 'xKiro could not verify the API key' : 'HINA server unreachable'}
          </div>
          <p className="mt-0.5 text-dim">
            {provider.state === 'not_configured'
              ? 'Add your xKiro key on the Secrets page (database icon at the top, then Secrets) with the name XKIRO_API_KEY, then reload. Slash commands and HINA Motion work without it.'
              : provider.state === 'key_rejected'
                ? (provider.error ?? 'The key was rejected.') + ' Slash commands and HINA Motion still work.'
                : 'The HINA service could not be reached. Check your connection and reload.'}
          </p>
        </div>
      </div>
    ) : null;

  return (
    <div className="flex h-full min-h-0">
      <div className="relative flex min-w-0 flex-1 flex-col">
        {!inspectorOpen && messages.length > 0 && (
          <button className="btn-ghost absolute right-3 top-3 z-10 text-xs" onClick={() => setInspectorOpen(true)} aria-label="Open inspector">
            <PanelRight size={15} />
            <span className="hidden md:inline">Inspector</span>
          </button>
        )}

        {messages.length === 0 ? (
          <div className="scroll-thin flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:px-6">
            <div className="w-full max-w-[760px]">
              <div className="label-mono mb-5 flex items-center gap-2">
                <span className={`h-1.5 w-1.5 rounded-full ${provider.state === 'connected' ? 'bg-ok' : provider.state === 'checking' ? 'animate-pulseDot bg-faint' : 'bg-warn'}`} />
                {provider.state === 'connected' ? `Connected · ${provider.provider} · ${provider.models.length} models` : provider.state === 'checking' ? 'Checking provider' : 'Provider offline'}
              </div>
              <h1 className="font-display text-[clamp(40px,6vw,72px)] font-medium leading-[1.02] tracking-[-0.04em]">
                What should we
                <br />
                <span className="text-dim">make real</span>
                <span className="text-accent">?</span>
              </h1>
              <div className="mt-10">
                {banner}
                {composer(true)}
              </div>
              <div className="hairline mt-8 grid border-t sm:grid-cols-2">
                {SUGGESTIONS.map((s, i) => (
                  <button
                    key={s.k}
                    onClick={() => setSeed({ text: s.t, n: Date.now() })}
                    className={`hairline group animate-rise border-b py-4 text-left transition-colors duration-[120ms] sm:px-4 ${i % 2 === 0 ? 'sm:border-r sm:pl-0' : ''}`}
                    style={{ animationDelay: `${120 + i * 50}ms` }}
                  >
                    <div className="label-mono mb-1 transition-colors duration-[120ms] group-hover:text-accent">{s.k}</div>
                    <div className="text-sm text-dim transition-colors duration-[120ms] group-hover:text-ink">{s.t}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              ref={scroller}
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
              }}
              className="scroll-thin flex-1 overflow-y-auto"
            >
              <div className="mx-auto w-full max-w-[760px] space-y-8 px-4 pb-10 pt-14 sm:px-6">
                {messages.map((m, i) => (
                  <MessageItem
                    key={m.id}
                    message={m}
                    prev={messages[i - 1]}
                    streaming={streaming}
                    onRetry={() => api.retry(m.id, model, depth)}
                    onBranch={() => api.branchFrom(m.id)}
                    onEdit={(t) => api.editAndResend(m.id, t, model, depth, agent)}
                    onOpenMotion={onOpenMotion}
                    onOpenCinema={onOpenCinema}
                    onOpenBuild={onOpenBuild}
                    onInspect={() => {
                      setRunId(m.run?.id ?? null);
                      setTab('run');
                      setInspectorOpen(true);
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="mx-auto w-full max-w-[760px] px-4 pb-4 sm:px-6">
              {banner}
              {composer(false)}
              <p className="mt-2 text-center font-mono text-[10px] text-faint">Enter to send · Shift+Enter for a new line · / for commands · ⌘K for everything</p>
            </div>
          </>
        )}
      </div>

      {inspectorOpen && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector"
            onPointerDown={startResize}
            className="hairline group relative hidden w-px cursor-col-resize border-l lg:block"
          >
            <div className="absolute inset-y-0 -left-1 w-2 transition-colors duration-[120ms] group-hover:bg-accent/40" />
          </div>
          <div className="fixed inset-0 z-30 animate-fade bg-black/40 lg:static lg:z-auto lg:animate-none lg:bg-transparent" onClick={(e) => e.target === e.currentTarget && setInspectorOpen(false)}>
            <div className="ml-auto h-full w-full max-w-md animate-rise lg:max-w-none" style={{ width: window.innerWidth >= 1024 ? width : undefined }}>
              <Inspector messages={messages} runId={runId} tab={tab} setTab={setTab} onOpenBuild={onOpenBuild} onClose={() => setInspectorOpen(false)} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
