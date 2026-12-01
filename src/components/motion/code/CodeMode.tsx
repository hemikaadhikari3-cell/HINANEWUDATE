import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { AlertTriangle, Check, Clapperboard, Download, Eye, Film, Loader2, Music2, Play, RotateCcw, Sparkles, Square, Wand2, X } from 'lucide-react';
import CodeEditor from '@/components/build/CodeEditor';
import CodeStage, { type StageEvent, type StageHandle } from '@/components/motion/code/CodeStage';
import { Shimmer, secs, useNow } from '@/components/chat/AgentTrace';
import { useHistory } from '@/hooks/useHistory';
import { writeMotionCode, type MotionCode, type MotionCodeInput, type TaskProgress } from '@/lib/agent';
import { load, save } from '@/lib/storage';
import { beatGrid, type AudioAnalysis } from '@/motion/audio';
import { STARTER_CODE } from '@/motion/code/player';
import { analyzeReference, referenceBrief, type Reference } from '@/motion/code/reference';
import { ASPECTS, compSize, type Aspect, type Comp } from '@/motion/model';

const KEY = 'hina.motion.code';
const MAX_FIXES = 3;
const REVIEW_FRAMES = 8;
const ROUND_OPTIONS = [0, 1, 2, 3, 4];
const selectCls = 'hairline rounded-md border bg-bg px-1.5 py-1 font-mono text-[11px] text-ink outline-none transition-colors duration-[120ms] hover:border-accent/40 focus:border-accent/60';
const DURATIONS = [5, 10, 15, 20, 30, 45, 60];
const IDEAS = ['Katana-slice my title on the drop, speed lines on every beat', 'Beat-cut my clips every 2 beats with flash hits and a cinematic grade', 'Glowing aura title, embers drifting, slow and moody'];
const RECREATE = 'Recreate the reference video as closely as possible: the same cuts, typography, colours, framing and pacing, synced to its own soundtrack.';

interface Task {
  label: string;
  think: string;
  narrate: string;
  chars: number;
  startedAt: number;
}

interface ReviewRound {
  round: number;
  frames: { t: number; url: string }[];
  score?: number;
  issues: string[];
  pending: boolean;
}

type RenderResult = { message: string; line?: number } | null;

interface Props {
  comp: Comp;
  update: (fn: (c: Comp) => Comp, tag?: string) => void;
  time: number;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  audio: AudioAnalysis | null;
  audioCtx: MutableRefObject<AudioContext | null>;
  onSound: (file: File) => Promise<boolean>;
  model: string;
  reviewModel: string | null;
  aiReady: boolean;
}

export default function CodeMode({ comp, update, time, playing, setPlaying, audio, audioCtx, onSound, model, reviewModel, aiReady }: Props) {
  const [running, setRunning] = useState(() => load<string>(KEY, STARTER_CODE) || STARTER_CODE);
  const draft = useHistory<string>(() => running);
  const [prompt, setPrompt] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [stageError, setStageError] = useState<{ message: string; line?: number } | null>(null);
  const [autoFix, setAutoFix] = useState(() => load<boolean>('hina.motion.autofix', true));
  const [clips, setClips] = useState<File[]>([]);
  const [clipDur, setClipDur] = useState<number[]>([]);
  const [exporting, setExporting] = useState<{ progress: number; cancel: () => void } | null>(null);
  const [reference, setReference] = useState<Reference | null>(null);
  const [refBusy, setRefBusy] = useState<{ name: string; progress: number; cancel: () => void } | null>(null);
  const [soundNote, setSoundNote] = useState('');
  const [rounds, setRounds] = useState(() => load<number>('hina.motion.polish', 2));
  const [reviews, setReviews] = useState<ReviewRound[]>([]);
  const rendered = useRef<((r: RenderResult) => void) | null>(null);
  const stage = useRef<StageHandle>(null);
  const abort = useRef<AbortController | null>(null);
  const fromHina = useRef(false);
  const fixes = useRef(0);
  const now = useNow(!!task);

  useEffect(() => save(KEY, running), [running]);
  useEffect(() => save('hina.motion.autofix', autoFix), [autoFix]);
  useEffect(() => save('hina.motion.polish', rounds), [rounds]);
  useEffect(() => () => abort.current?.abort(), []);

  const grid = useMemo(() => (audio ? beatGrid(audio) : null), [audio]);
  const { W, H } = compSize(comp.aspect);
  const stageComp = useMemo(
    () => ({ W, H, fps: comp.fps, duration: comp.duration, title: comp.title, subtitle: comp.subtitle, palette: comp.palette }),
    [W, H, comp.fps, comp.duration, comp.title, comp.subtitle, comp.palette],
  );

  const apply = (code: string, byHina: boolean) => {
    fromHina.current = byHina;
    setStageError(null);
    setRunning(code);
    if (code !== draft.value) draft.commit(() => code);
  };

  const waitRender = () =>
    new Promise<RenderResult>((resolve) => {
      const timer = setTimeout(() => done(null), 8000);
      const done = (r: RenderResult) => {
        clearTimeout(timer);
        if (rendered.current === done) rendered.current = null;
        resolve(r);
      };
      rendered.current = done;
    });

  const ask = async (request: string, fix?: { message: string; line?: number }) => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    if (!fix) fixes.current = 0;
    setNote(null);
    if (!fix) setReviews([]);
    const onProgress = (p: TaskProgress) =>
      setTask((t) => t && { ...t, chars: p.chars || t.chars, think: p.think ? (t.think + p.think).slice(-1400) : t.think, narrate: p.narrate ?? t.narrate });
    const base: MotionCodeInput = {
      prompt: request,
      code: '',
      comp: stageComp,
      audio: audio && grid ? { name: audio.name, bpm: grid.bpm, beats: grid.beats.length, duration: grid.duration } : null,
      clips: clips.length,
      reference: reference ? { brief: referenceBrief(reference, grid?.beats ?? null), frames: reference.frames } : undefined,
      model,
    };
    const run = (label: string, extra: Partial<MotionCodeInput>) => {
      setTask({ label, think: '', narrate: '', chars: 0, startedAt: Date.now() });
      return writeMotionCode({ ...base, ...extra }, onProgress, ac.signal);
    };
    const show = (out: MotionCode) => {
      const wait = waitRender();
      apply(out.code, true);
      update((c) => ({ ...c, title: out.title || c.title, duration: out.duration ?? c.duration, palette: out.palette ?? c.palette }), 'code-meta');
      setPlaying(true);
      return wait;
    };
    try {
      let out = await run(fix ? `Repairing the script (attempt ${fixes.current} of ${MAX_FIXES})` : running ? 'Writing your animation' : 'Writing', {
        code: fix ? running : draft.value,
        error: fix?.message,
        line: fix?.line,
      });
      if (ac.signal.aborted) return;
      let err = await show(out);
      if (!fix) setPrompt('');
      let final = fix ? 'Fixed and running again.' : out.summary || 'Your animation is playing.';
      const polish = !fix && rounds > 0 && !!reviewModel;
      let repairs = 0;
      for (let round = 1; polish && round <= rounds && !ac.signal.aborted; ) {
        if (err) {
          if (repairs >= MAX_FIXES) break;
          repairs += 1;
          out = await run(`Repairing before review (attempt ${repairs} of ${MAX_FIXES})`, { code: out.code, error: err.message, line: err.line });
          if (ac.signal.aborted) return;
          err = await show(out);
          continue;
        }
        setTask({ label: `Watching her render · round ${round}`, think: '', narrate: '', chars: 0, startedAt: Date.now() });
        const frames = await stage.current!.snap(Array.from({ length: REVIEW_FRAMES }, (_, i) => Math.round(((i + 0.5) / REVIEW_FRAMES) * comp.duration * 100) / 100));
        if (ac.signal.aborted) return;
        const r = round;
        setReviews((list) => [...list, { round: r, frames, issues: [], pending: true }]);
        const rev = await run(`Reviewing and polishing · round ${round} of ${rounds}`, { code: out.code, review: { round, frames }, model: reviewModel! });
        if (ac.signal.aborted) return;
        setReviews((list) => list.map((x) => (x.round === r ? { ...x, score: rev.score, issues: rev.issues, pending: false } : x)));
        if (rev.done || (rev.score ?? 0) >= 9) {
          final = `HINA rated it ${rev.score ?? 9}/10 and signed it off.`;
          break;
        }
        out = rev;
        err = await show(out);
        final = round === rounds ? `Polished over ${rounds} round${rounds > 1 ? 's' : ''}. Review it again for more.` : final;
        round += 1;
      }
      setNote({ ok: true, text: final });
    } catch (e) {
      setReviews((list) => list.filter((x) => !x.pending));
      if (!ac.signal.aborted) setNote({ ok: false, text: (e as Error).message });
    } finally {
      if (abort.current === ac) {
        abort.current = null;
        setTask(null);
      }
    }
  };

  const onStage = (e: StageEvent) => {
    if (e.type === 'clips') setClipDur(e.durations);
    else if (e.type === 'ok') {
      setStageError(null);
      rendered.current?.(null);
    } else {
      const err = e.type === 'frozen' ? { message: 'The script froze, most likely an endless loop.' } : { message: e.message, line: e.line };
      setStageError(err);
      if (rendered.current) return rendered.current(err);
      if (autoFix && aiReady && fromHina.current && !abort.current && fixes.current < MAX_FIXES) {
        fixes.current += 1;
        void ask('', err);
      }
    }
  };

  const exportVideo = () => {
    if (!stage.current) return;
    setPlaying(false);
    const scale = 1280 / Math.max(W, H);
    const c = document.createElement('canvas');
    c.width = Math.round(W * scale);
    c.height = Math.round(H * scale);
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    const stream = c.captureStream(comp.fps);
    let audioSrc: AudioBufferSourceNode | null = null;
    if (audio && audioCtx.current) {
      const dest = audioCtx.current.createMediaStreamDestination();
      audioSrc = audioCtx.current.createBufferSource();
      audioSrc.buffer = audio.buffer;
      audioSrc.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
    const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
    if (!mime) {
      setNote({ ok: false, text: 'This browser cannot record video. Try Chrome, Edge or Firefox.' });
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 12_000_000 });
    const chunks: Blob[] = [];
    let cancelled = false;
    let raf = 0;
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      cancelAnimationFrame(raf);
      stage.current?.capture(null);
      try {
        audioSrc?.stop();
      } catch {
        /* not started */
      }
      setExporting(null);
      if (cancelled) return;
      const url = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `hina-${(comp.title || 'motion').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    };
    stage.current.capture((bmp) => {
      ctx.drawImage(bmp, 0, 0, c.width, c.height);
      bmp.close();
    });
    stage.current.drive(0);
    rec.start(250);
    void audioCtx.current?.resume();
    audioSrc?.start();
    const start = performance.now();
    const step = (t0: number) => {
      const t = (t0 - start) / 1000;
      if (t >= comp.duration) {
        rec.stop();
        return;
      }
      stage.current?.drive(t);
      setExporting((x) => x && { ...x, progress: t / comp.duration });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    setExporting({
      progress: 0,
      cancel: () => {
        cancelled = true;
        rec.stop();
      },
    });
  };

  const addClips = (list: FileList | null) => {
    const vids = [...(list ?? [])].filter((f) => f.type.startsWith('video/'));
    if (vids.length) setClips((c) => [...c, ...vids].slice(0, 12));
    if (vids[0] && !audio) void takeSound(vids[0]);
  };

  const takeSound = async (f: File) => {
    setSoundNote('');
    const ok = await onSound(f);
    setSoundNote(ok ? `Using the sound from ${f.name} as the music.` : `${f.name} has no sound this browser can read.`);
    return ok;
  };

  const loadReference = async (f: File) => {
    const ac = new AbortController();
    setRefBusy({ name: f.name, progress: 0, cancel: () => ac.abort() });
    setNote(null);
    try {
      const [ref] = await Promise.all([analyzeReference(f, (p) => setRefBusy((b) => b && { ...b, progress: p }), ac.signal), takeSound(f)]);
      setReference(ref);
      setClips((c) => (c.includes(f) ? c : [f, ...c].slice(0, 12)));
      if (Math.abs(ref.duration - comp.duration) > 0.2) update((c) => ({ ...c, duration: Math.round(ref.duration * 10) / 10 }), 'ref-duration');
    } catch (e) {
      if (!ac.signal.aborted) setNote({ ok: false, text: (e as Error).message });
    } finally {
      setRefBusy(null);
    }
  };
  const dirty = draft.value !== running;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <aside className="hairline order-2 flex shrink-0 flex-col border-t lg:order-1 lg:w-72 lg:border-r lg:border-t-0" aria-label="Write with HINA">
        <div className="scroll-thin min-h-0 flex-1 space-y-5 overflow-y-auto p-3">
          <div>
            <p className="label-mono mb-1.5">Write with HINA</p>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && prompt.trim() && aiReady) void ask(prompt.trim());
              }}
              rows={4}
              placeholder="Describe the motion. HINA writes custom animation code for it."
              className="hairline w-full resize-none rounded-lg border bg-bg px-2.5 py-2 text-xs leading-relaxed text-ink outline-none transition-colors duration-[120ms] placeholder:text-faint focus:border-accent/60"
              aria-label="Describe the animation"
            />
            <div className="mt-1.5 flex gap-1.5">
              {task ? (
                <button onClick={() => abort.current?.abort()} className="btn-ghost flex-1 justify-center text-xs">
                  <Square size={12} /> Stop
                </button>
              ) : (
                <button onClick={() => ask(prompt.trim())} disabled={!aiReady || !prompt.trim()} className="btn-primary flex-1 justify-center text-xs" title={aiReady ? 'Ctrl/Cmd + Enter' : 'Connect an AI provider to use this'}>
                  <Sparkles size={13} /> {running ? 'Write / revise' : 'Write'}
                </button>
              )}
            </div>
            {!aiReady && <p className="mt-1.5 text-[11px] text-faint">Needs a connected AI provider. You can still edit and run scripts by hand.</p>}
            {!task && !prompt && (
              <div className="mt-2 flex flex-col gap-1">
                {IDEAS.map((i) => (
                  <button key={i} onClick={() => setPrompt(i)} className="rounded-md px-2 py-1 text-left text-[11px] leading-snug text-dim transition-colors duration-[120ms] hover:bg-line/5 hover:text-ink">
                    {i}
                  </button>
                ))}
              </div>
            )}
          </div>

          {task && (
            <div className="animate-rise rounded-lg border border-accent/20 bg-accent/5 p-2.5">
              <div className="flex items-center gap-2 text-xs text-ink">
                <Loader2 size={12} className="animate-spin text-accent" />
                <span className="min-w-0 flex-1 truncate">
                  <Shimmer text={task.label} on />
                </span>
                <span className="font-mono text-[10px] text-faint">{secs(now - task.startedAt)}</span>
              </div>
              {task.narrate && <p className="mt-1.5 text-[11px] leading-relaxed text-dim">{task.narrate}</p>}
              {task.think && (
                <p className="mt-1.5 max-h-24 overflow-hidden whitespace-pre-wrap font-mono text-[10px] leading-relaxed text-faint [mask-image:linear-gradient(to_bottom,transparent,black_40%)]">
                  {task.think.slice(-500)}
                </p>
              )}
              {task.chars > 0 && <p className="mt-1.5 font-mono text-[10px] text-faint">writing · {(task.chars / 1000).toFixed(1)}k chars</p>}
            </div>
          )}
          {note && !task && (
            <p className={`flex animate-fade gap-1.5 text-[11px] leading-relaxed ${note.ok ? 'text-dim' : 'text-err'}`}>
              {note.ok ? <Check size={12} className="mt-0.5 shrink-0 text-ok" /> : <AlertTriangle size={12} className="mt-0.5 shrink-0" />}
              {note.text}
            </p>
          )}

          <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px] text-dim">
            <span>Auto-fix errors (up to {MAX_FIXES} tries)</span>
            <input type="checkbox" checked={autoFix} onChange={(e) => setAutoFix(e.target.checked)} className="accent-[rgb(var(--accent))]" />
          </label>

          <div>
            <label className="flex items-center justify-between gap-2 text-[11px] text-dim">
              <span className="flex items-center gap-1.5">
                <Eye size={12} className="text-accent" /> Self-review rounds
              </span>
              <select className={selectCls} value={rounds} onChange={(e) => setRounds(Number(e.target.value))} aria-label="Self-review rounds">
                {ROUND_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? 'Off' : n}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-1 text-[11px] leading-relaxed text-faint">
              {reviewModel
                ? 'After writing, HINA watches her own render frame by frame, scores it, and rewrites it until it reaches 9/10.'
                : aiReady
                  ? 'Needs a model that can see images, such as GPT 6.2 Sol.'
                  : 'Available once an AI provider is connected.'}
            </p>
            {reviews.length > 0 && (
              <ol className="mt-2 space-y-2">
                {reviews.map((r) => (
                  <li key={r.round} className="hairline animate-rise rounded-md border p-2">
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="font-mono text-faint">Round {r.round}</span>
                      <span className="ml-auto">
                        {r.pending ? (
                          <Loader2 size={12} className="animate-spin text-accent" />
                        ) : r.score != null ? (
                          <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${r.score >= 9 ? 'bg-ok/15 text-ok' : r.score >= 7 ? 'bg-warn/15 text-warn' : 'bg-err/15 text-err'}`}>{r.score}/10</span>
                        ) : (
                          <span className="font-mono text-[10px] text-faint">no score</span>
                        )}
                      </span>
                    </div>
                    <div className="mt-1.5 flex gap-1 overflow-x-auto pb-1 scroll-thin">
                      {r.frames.map((f) => (
                        <img key={f.t} src={f.url} alt={`Render at ${f.t}s`} title={`${f.t}s`} className="h-9 shrink-0 rounded-sm object-cover" />
                      ))}
                    </div>
                    {r.issues.length > 0 && (
                      <ul className="mt-1.5 space-y-1">
                        {r.issues.map((i) => (
                          <li key={i} className="flex gap-1.5 text-[11px] leading-snug text-dim">
                            <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-warn" />
                            {i}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="label-mono">Recreate a video</p>
              {!refBusy && (
                <label className="btn-ghost cursor-pointer !py-0.5 text-[11px]">
                  <Clapperboard size={12} /> {reference ? 'Replace' : 'Upload'}
                  <input type="file" accept="video/*" className="sr-only" onChange={(e) => (e.target.files?.[0] && void loadReference(e.target.files[0]), (e.target.value = ''))} />
                </label>
              )}
            </div>
            {refBusy ? (
              <div className="hairline animate-fade rounded-md border p-2">
                <div className="flex items-center gap-2 text-[11px] text-ink">
                  <Loader2 size={12} className="animate-spin text-accent" />
                  <span className="min-w-0 flex-1 truncate">Reading every 0.1s of {refBusy.name}</span>
                  <button onClick={refBusy.cancel} className="text-faint hover:text-err" aria-label="Cancel analysis">
                    <X size={12} />
                  </button>
                </div>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line/10">
                  <div className="h-full bg-accent transition-[width] duration-150" style={{ width: `${refBusy.progress * 100}%` }} />
                </div>
              </div>
            ) : reference ? (
              <div className="hairline animate-fade space-y-2 rounded-md border p-2">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="min-w-0 flex-1 truncate text-ink">{reference.name}</span>
                  <button onClick={() => setReference(null)} className="text-faint hover:text-err" aria-label="Remove reference">
                    <X size={12} />
                  </button>
                </div>
                <p className="font-mono text-[10px] text-faint">
                  {reference.duration.toFixed(1)}s · {reference.shots.length} shots · {reference.cuts.length} cuts
                </p>
                <div className="flex gap-1 overflow-x-auto pb-1 scroll-thin">
                  {reference.frames.map((f) => (
                    <img key={f.t} src={f.url} alt={`Frame at ${f.t}s`} title={`${f.t}s`} className="h-10 shrink-0 rounded-sm object-cover" />
                  ))}
                </div>
                <button onClick={() => ask(prompt.trim() ? `${RECREATE} ${prompt.trim()}` : RECREATE)} disabled={!aiReady || !!task} className="btn-primary w-full justify-center text-xs">
                  <Wand2 size={12} /> Recreate it
                </button>
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-faint">Upload a video to copy. HINA measures its cuts, colours and motion, looks at its key frames, and uses its own song.</p>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="label-mono">Footage</p>
              <label className="btn-ghost cursor-pointer !py-0.5 text-[11px]">
                <Film size={12} /> Add clips
                <input type="file" accept="video/*" multiple className="sr-only" onChange={(e) => (addClips(e.target.files), (e.target.value = ''))} />
              </label>
            </div>
            {clips.length ? (
              <ul className="space-y-1">
                {clips.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="hairline flex items-center gap-2 rounded-md border px-2 py-1 text-[11px]">
                    <span className="font-mono text-faint">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate text-ink">{f.name}</span>
                    <span className="font-mono text-faint">{clipDur[i] ? `${clipDur[i].toFixed(1)}s` : ''}</span>
                    <button onClick={() => void takeSound(f)} className="text-faint transition-colors hover:text-accent" aria-label={`Use the sound from ${f.name} as music`} title="Use this clip's sound as the music">
                      <Music2 size={12} />
                    </button>
                    <button onClick={() => setClips((c) => c.filter((_, j) => j !== i))} className="text-faint transition-colors hover:text-err" aria-label={`Remove ${f.name}`}>
                      <X size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] leading-relaxed text-faint">Add video clips and ask HINA to cut them to your song's beats.</p>
            )}
          </div>

          <div>
            <p className="label-mono mb-1.5">Music</p>
            {grid && audio ? (
              <div className="hairline grid grid-cols-3 gap-px overflow-hidden rounded-md border bg-line/10 text-center">
                {[
                  ['BPM', String(grid.bpm)],
                  ['Beats', String(grid.beats.length)],
                  ['Length', `${grid.duration.toFixed(1)}s`],
                ].map(([k, v]) => (
                  <div key={k} className="bg-bg px-1 py-1.5">
                    <div className="font-mono text-xs text-ink">{v}</div>
                    <div className="text-[10px] text-faint">{k}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] leading-relaxed text-faint">Add a song in the timeline below, or a video to use its sound. HINA detects its tempo and beats and syncs every hit to them.</p>
            )}
            {soundNote && <p className="mt-1.5 animate-fade text-[11px] text-dim">{soundNote}</p>}
          </div>
        </div>
      </aside>

      <section className="order-1 flex min-h-[360px] min-w-0 flex-1 flex-col lg:order-2" aria-label="Code composition">
        <div className="hairline flex items-center gap-1 border-b px-3 py-1.5">
          <span className="mr-2 truncate font-display text-sm font-medium tracking-tight">{comp.title || 'Untitled'}</span>
          <select className={selectCls} value={comp.aspect} onChange={(e) => update((c) => ({ ...c, aspect: e.target.value as Aspect }))} aria-label="Aspect ratio">
            {ASPECTS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select className={selectCls} value={DURATIONS.includes(comp.duration) ? comp.duration : ''} onChange={(e) => update((c) => ({ ...c, duration: Number(e.target.value) }))} aria-label="Duration">
            {!DURATIONS.includes(comp.duration) && <option value="">{comp.duration.toFixed(1)}s</option>}
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {d}s
              </option>
            ))}
          </select>
          <button className="btn-ghost ml-auto shrink-0 whitespace-nowrap !py-1 text-xs" onClick={exportVideo} disabled={!!exporting || !!stageError} title="Records a WebM with your music, in real time">
            <Download size={13} /> <span className="hidden sm:inline">Export video</span>
          </button>
        </div>
        <div className="relative min-h-0 flex-1 bg-[radial-gradient(circle_at_50%_40%,rgb(var(--line)/0.04),transparent_70%)] p-4 sm:p-6">
          <CodeStage ref={stage} code={running} comp={stageComp} grid={grid} clips={clips} time={time} playing={playing} onEvent={onStage} />
          {stageError && !exporting && (
            <div className="absolute inset-x-4 bottom-4 flex animate-rise items-start gap-2.5 rounded-lg border border-err/30 bg-surface/95 px-3 py-2.5 shadow-xl backdrop-blur sm:inset-x-6">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-err" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink">The script hit an error{stageError.line ? ` on line ${stageError.line}` : ''}</p>
                <p className="mt-0.5 truncate font-mono text-[11px] text-dim">{stageError.message}</p>
              </div>
              {aiReady && !task && (
                <button
                  className="btn-primary shrink-0 !py-1 text-xs"
                  onClick={() => {
                    fixes.current = 1;
                    void ask('', stageError);
                  }}
                >
                  <Wand2 size={12} /> Fix with HINA
                </button>
              )}
            </div>
          )}
          {exporting && (
            <div className="absolute inset-x-6 bottom-6 flex animate-rise items-center gap-3 rounded-lg bg-raised/95 px-4 py-3 shadow-xl backdrop-blur">
              <Loader2 size={14} className="animate-spin text-accent" />
              <div className="flex-1">
                <div className="mb-1 text-xs text-ink">Recording in real time · {Math.round(exporting.progress * 100)}%</div>
                <div className="h-1 overflow-hidden rounded-full bg-line/10">
                  <div className="h-full bg-accent transition-[width] duration-100" style={{ width: `${exporting.progress * 100}%` }} />
                </div>
              </div>
              <button className="btn-ghost !p-1" onClick={exporting.cancel} aria-label="Cancel export">
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      </section>

      <div className="hairline order-3 flex h-[480px] shrink-0 flex-col border-t lg:h-auto lg:w-[440px] lg:border-l lg:border-t-0">
        <div className="hairline flex items-center gap-1 border-b px-3 py-1.5">
          <span className="label-mono">Script</span>
          {dirty && <span className="ml-1 h-1.5 w-1.5 animate-pulseDot rounded-full bg-warn" title="Unapplied changes" />}
          <button className="btn-ghost ml-auto !py-1 text-[11px]" onClick={() => apply(STARTER_CODE, false)} title="Reset to the starter script">
            <RotateCcw size={12} /> Starter
          </button>
          <button className="btn-primary !py-1 text-[11px]" onClick={() => apply(draft.value, false)} disabled={!dirty} title="Run your edits (Ctrl/Cmd + Enter)">
            <Play size={12} /> Run
          </button>
        </div>
        <CodeEditor value={draft.value} lang="js" onChange={(v) => draft.commit(() => v, 'type')} onRun={() => apply(draft.value, false)} onUndo={draft.undo} onRedo={draft.redo} onCursor={() => undefined} />
      </div>
    </div>
  );
}
