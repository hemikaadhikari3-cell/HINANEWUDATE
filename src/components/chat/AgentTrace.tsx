import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, FileText, MessageCircle, PenLine } from 'lucide-react';
import type { Message, Run } from '@/lib/types';

const WAITING = ['Gathering thoughts', 'Connecting the dots', 'Thinking it through', 'Weighing the options'];

export const secs = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

export function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

function AgentMark({ active }: { active: boolean }) {
  return (
    <span className={`relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${active ? 'bg-accent' : 'bg-line/20'} transition-colors duration-200`}>
      {active && <span className="absolute inset-0 animate-ping rounded-full bg-accent/40" style={{ animationDuration: '1.8s' }} />}
      <span className="relative flex gap-[3px]">
        <span className={`h-[7px] w-[2.5px] origin-center animate-blink rounded-full ${active ? 'bg-bg' : 'bg-dim'}`} />
        <span className={`h-[7px] w-[2.5px] origin-center animate-blink rounded-full ${active ? 'bg-bg' : 'bg-dim'}`} />
      </span>
    </span>
  );
}

export function Shimmer({ text, on }: { text: string; on: boolean }) {
  if (!on) return <>{text}</>;
  return (
    <span
      className="animate-shimmer bg-clip-text text-transparent"
      style={{ backgroundImage: 'linear-gradient(90deg, rgb(var(--dim)) 0%, rgb(var(--dim)) 40%, rgb(var(--ink)) 50%, rgb(var(--dim)) 60%, rgb(var(--dim)) 100%)', backgroundSize: '200% 100%' }}
    >
      {text}
    </span>
  );
}

function Step({ icon: Icon, label, count, active }: { icon: typeof BookOpen; label: string; count?: number; active?: boolean }) {
  return (
    <div className="flex animate-fade items-center gap-2.5 py-1 text-[14px] text-dim">
      <Icon size={16} strokeWidth={1.75} className="shrink-0 text-faint" />
      <Shimmer text={label} on={!!active} />
      {count ? <span className="font-mono text-xs text-faint">{count}</span> : null}
    </div>
  );
}

function Thinking({ run, running, answering }: { run: Run; running: boolean; answering: boolean }) {
  const thinkingNow = running && !answering;
  const [open, setOpen] = useState(true);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [wordIdx, setWordIdx] = useState(0);

  useEffect(() => {
    if (answering) setOpen(false);
  }, [answering]);

  useEffect(() => {
    if (!thinkingNow || run.thinking) return;
    const t = setInterval(() => setWordIdx((i) => (i + 1) % WAITING.length), 2200);
    return () => clearInterval(t);
  }, [thinkingNow, run.thinking]);

  useEffect(() => {
    const el = box.current;
    if (el && thinkingNow && !full) el.scrollTop = el.scrollHeight;
  }, [run.thinking, thinkingNow, full]);

  const text = run.thinking?.trim() ?? '';
  const took = run.thinkStart && run.thinkEnd ? run.thinkEnd - run.thinkStart : 0;
  const label = thinkingNow ? (text ? 'Thinking it through' : WAITING[wordIdx]) : took >= 1000 ? `Thought for ${secs(took)}` : 'Thought it through';
  const long = text.length > 420;

  return (
    <div>
      <button
        onClick={() => text && setOpen((o) => !o)}
        className="group/t flex items-center gap-2.5 py-1 text-[14px] text-dim transition-colors duration-[120ms] hover:text-ink"
        aria-expanded={open}
      >
        <MessageCircle size={16} strokeWidth={1.75} className="shrink-0 text-faint" />
        <Shimmer text={label} on={thinkingNow} />
        {text && <ChevronDown size={14} className={`text-faint transition-transform duration-200 ${open ? '' : '-rotate-90'}`} />}
      </button>
      {text && (
        <div className={`grid transition-[grid-template-rows,opacity] duration-[260ms] ease-out ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
          <div className="overflow-hidden">
            <div className="relative ml-[7px] flex gap-3 pb-1 pl-0">
              <span className="mt-0 h-4 w-3 shrink-0 rounded-bl-lg border-b border-l border-line/25" />
              <div className="min-w-0 flex-1">
                <div
                  ref={box}
                  className={`scroll-thin whitespace-pre-wrap text-[14px] leading-[1.6] text-faint ${full ? '' : 'max-h-36 overflow-y-auto'}`}
                  style={full || !long ? undefined : { maskImage: 'linear-gradient(to bottom, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%)', WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%)' }}
                >
                  {text}
                </div>
                {long && !thinkingNow && (
                  <button onClick={() => setFull((f) => !f)} className="mt-1.5 text-xs font-medium text-dim hover:text-ink">
                    {full ? 'Show less' : 'Show more'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AgentTrace({ message, prev }: { message: Message; prev?: Message }) {
  const run = message.run!;
  const running = run.status === 'running';
  const now = useNow(running);
  const elapsed = (run.endedAt ?? now) - run.startedAt;
  const answering = message.content.length > 0;
  const stages = run.events.filter((e) => e.kind === 'stage').map((e) => e.stage);
  const files = prev?.role === 'user' ? prev.attachments?.length ?? 0 : 0;
  const thinkingSeen = stages.includes('planning') || !!run.thinking || (running && !answering);
  const failed = run.status === 'error' || run.status === 'cancelled';

  const head = running
    ? { a: 'Working', b: `for ${secs(elapsed)}`, tone: 'text-accent' }
    : failed
      ? { a: run.status === 'cancelled' ? 'Stopped' : 'Ran into a problem', b: `after ${secs(elapsed)}`, tone: run.status === 'cancelled' ? 'text-warn' : 'text-err' }
      : { a: 'Worked', b: `for ${secs(elapsed)}`, tone: 'text-dim' };

  return (
    <div className="mb-3">
      <div className="flex items-center gap-2.5 pb-3">
        <AgentMark active={running} />
        <span className={`text-[15px] font-medium tabular-nums ${head.tone}`}>
          {head.a} <span className={running ? 'text-accent/80' : ''}>{head.b}</span>
        </span>
      </div>
      <div className="border-t border-line/10 pt-2">
        {stages.includes('understanding') && <Step icon={BookOpen} label="Read the conversation" />}
        {files > 0 && <Step icon={FileText} label="Read attachments" count={files} />}
        {thinkingSeen && <Thinking run={run} running={running} answering={answering} />}
        {running && answering && <Step icon={PenLine} label="Writing the answer" active />}
      </div>
    </div>
  );
}
