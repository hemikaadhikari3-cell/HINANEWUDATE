import { directMotion, directorStep, draftStoryboard, editBuild, reviewArtifact, type TaskProgress } from '@/lib/agent';
import { PRESET_BRIEF } from '@/motion/model';
import { uid, type AgentRun, type Artifact, type ArtifactKind, type Message, type ToolCall, type ToolName } from '@/lib/types';

const MAX_STEPS = 10;
const TOOLS: ToolName[] = ['motion_title', 'storyboard', 'build_page', 'review'];
const KIND_OF: Record<Exclude<ToolName, 'review'>, ArtifactKind> = { motion_title: 'motion', storyboard: 'storyboard', build_page: 'page' };

type Raw = Record<string, unknown>;
const str = (v: unknown, n = 4000) => (typeof v === 'string' ? v.slice(0, n) : '');

function asObject(v: unknown): Raw {
  if (typeof v === 'string') {
    const m = v.match(/\{[\s\S]*\}/);
    try {
      return m ? asObject(JSON.parse(m[0])) : {};
    } catch {
      return {};
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const o = v as Raw;
  if (!('calls' in o) && !('plan' in o)) for (const k of ['result', 'response', 'output', 'data']) if (o[k] && typeof o[k] === 'object') return asObject(o[k]);
  return o;
}

function normalizeTool(v: unknown): ToolName | null {
  const t = String(v ?? '').toLowerCase().replace(/^functions?\./, '').replace(/[\s-]/g, '_');
  if (TOOLS.includes(t as ToolName)) return t as ToolName;
  if (/motion|title|typograph|kinetic/.test(t)) return 'motion_title';
  if (/story|shot|cinema|scene/.test(t)) return 'storyboard';
  if (/page|build|site|html|web/.test(t)) return 'build_page';
  if (/review|critic|score/.test(t)) return 'review';
  return null;
}

function parseCalls(raw: Raw) {
  const list = (Array.isArray(raw.calls) ? raw.calls : Array.isArray(raw.tool_calls) ? raw.tool_calls : Array.isArray(raw.tools) ? raw.tools : []) as Raw[];
  return list
    .map((c) => {
      const fn = (c.function ?? {}) as Raw;
      const tool = normalizeTool(c.tool ?? c.name ?? fn.name);
      let args = c.args ?? c.arguments ?? c.input ?? c.parameters ?? fn.arguments ?? {};
      if (typeof args === 'string') args = asObject(args);
      return tool ? { tool, args: args as Raw } : null;
    })
    .filter((c): c is { tool: ToolName; args: Raw } => !!c)
    .slice(0, 4);
}

function seedCalls(goal: string) {
  const g = goal.toLowerCase();
  const calls: { tool: ToolName; args: Raw }[] = [];
  if (/typograph|title|motion|kinetic|text|logo|intro/.test(g) || !/page|site|web|landing/.test(g)) calls.push({ tool: 'motion_title', args: { prompt: goal } });
  if (/cinema|film|video|ad|trailer|scene|shot|story|commercial/.test(g)) calls.push({ tool: 'storyboard', args: { brief: goal } });
  if (/page|site|web|landing|html/.test(g)) calls.push({ tool: 'build_page', args: { instruction: goal } });
  return calls;
}

export function pageHtml(a: Artifact) {
  return typeof a.data === 'string' ? a.data : '';
}

function digest(a: Artifact) {
  const d = (a.data ?? {}) as Raw;
  const base = { id: a.id, kind: a.kind, title: a.title, version: a.version, score: a.score ?? null, fixes: a.fixes ?? [] };
  if (a.kind === 'motion') return { ...base, preset: d.preset, palette: d.palette, duration: d.duration, aspect: d.aspect };
  if (a.kind === 'storyboard') return { ...base, logline: d.logline, shots: Array.isArray(d.shots) ? d.shots.length : 0, look: d.look };
  return { ...base, size: pageHtml(a).length };
}

function revisionNote(prev: Artifact | undefined) {
  if (!prev) return '';
  const fixes = prev.fixes?.length ? `\nApply these critic fixes:\n- ${prev.fixes.join('\n- ')}` : '';
  return fixes;
}

function labelFor(tool: ToolName, args: Raw, artifacts: Artifact[]) {
  const target = artifacts.find((a) => a.id === args.artifact);
  if (tool === 'review') return `Reviewing ${target ? `“${target.title}”` : 'work'}`;
  const verb = target ? 'Revising' : 'Creating';
  const noun = tool === 'motion_title' ? 'motion title' : tool === 'storyboard' ? 'storyboard' : 'web page';
  return `${verb} ${noun}${target ? ` “${target.title}”` : ''}`;
}

interface Ctx {
  goal: string;
  model: string;
  signal: AbortSignal;
  artifacts: Artifact[];
  nextId: () => string;
}

async function runTool(tool: ToolName, args: Raw, ctx: Ctx, onChars: (n: number) => void): Promise<{ summary: string; artifact?: Artifact }> {
  const prev = ctx.artifacts.find((a) => a.id === args.artifact);
  const progress = (p: TaskProgress) => p.chars && onChars(p.chars);

  if (tool === 'review') {
    if (!prev) throw new Error('No artifact with that id to review.');
    const content = prev.kind === 'page' ? pageHtml(prev) : JSON.stringify(prev.data);
    const r = ((await reviewArtifact(ctx.goal, prev.kind, content, ctx.model, ctx.signal, progress)) ?? {}) as Raw;
    const score = typeof r.score === 'number' ? Math.max(1, Math.min(10, Math.round(r.score * 10) / 10)) : 5;
    const fixes = Array.isArray(r.fixes) ? r.fixes.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
    return { summary: `Scored ${score}/10${fixes.length ? ` · ${fixes.length} fix${fixes.length > 1 ? 'es' : ''}` : ''}`, artifact: { ...prev, score, fixes } };
  }

  const kind = KIND_OF[tool];
  const base = { id: prev?.id ?? ctx.nextId(), kind, version: (prev?.version ?? 0) + 1, score: undefined, fixes: undefined };

  if (tool === 'motion_title') {
    const prompt = str(args.prompt) + (prev ? `\n\nRevise this existing direction:\n${JSON.stringify(prev.data)}${revisionNote(prev)}` : '');
    const spec = (await directMotion(prompt, prev?.title ?? '', ctx.model, PRESET_BRIEF)) as Raw;
    const title = str(spec.title, 60) || prev?.title || 'Untitled title';
    return { summary: `${title} · ${String(spec.preset ?? 'preset')}`, artifact: { ...base, title, data: spec } };
  }

  if (tool === 'storyboard') {
    const brief = str(args.brief) + (prev ? `\n\nRevise this storyboard:\n${JSON.stringify(prev.data)}${revisionNote(prev)}` : '');
    const sb = (await draftStoryboard(brief, ctx.model)) as Raw;
    const shots = Array.isArray(sb.shots) ? sb.shots.length : 0;
    const title = str(sb.title, 80) || prev?.title || 'Untitled film';
    return { summary: `${title} · ${shots} shots`, artifact: { ...base, title, data: sb } };
  }

  const files = prev ? [{ path: 'index.html', content: pageHtml(prev) }] : [];
  const instruction = `Deliver everything in a single self-contained index.html (inline CSS and JS).\n${str(args.instruction)}${revisionNote(prev)}`;
  const r = ((await editBuild(instruction, files, ctx.model, progress)) ?? {}) as Raw;
  const out = Array.isArray(r.files) ? (r.files as { path?: unknown; content?: unknown }[]) : [];
  const html = out.find((f) => f.path === 'index.html' && typeof f.content === 'string')?.content as string | undefined;
  if (!html) throw new Error('The page builder returned no index.html.');
  const title = html.match(/<title>([^<]{1,80})<\/title>/i)?.[1]?.trim() || prev?.title || 'Web page';
  return { summary: str(r.summary, 160) || `${title} built`, artifact: { ...base, title, data: html } };
}

export async function runDirector(
  history: Message[],
  model: string,
  signal: AbortSignal,
  update: (fn: (a: AgentRun) => AgentRun) => void,
): Promise<string> {
  const conversation = history.slice(-8).map((m) => ({ role: m.role, content: m.content }));
  const goal = [...history].reverse().find((m) => m.role === 'user')?.content ?? '';
  let plan: AgentRun['plan'] = [];
  let artifacts: Artifact[] = [];
  const log: string[] = [];
  let counter = 0;
  const nextId = () => `a${++counter}`;
  update((a) => ({ ...a, startedAt: a.startedAt ?? Date.now() }));

  for (let step = 1; step <= MAX_STEPS; step++) {
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
    const t0 = Date.now();
    let reasoning = '';
    update((a) => ({ ...a, thinking: true, live: { reasoning: '', narration: '', startedAt: t0, chars: 0 } }));
    const onThink = (p: TaskProgress) => {
      if (p.think) reasoning = (reasoning + p.think).slice(-6000);
      update((a) => ({
        ...a,
        live: a.live && { ...a.live, reasoning, narration: p.narrate ?? a.live.narration, chars: p.chars || a.live.chars },
      }));
    };
    const input = { conversation, plan, log, artifacts: artifacts.map(digest), step, maxSteps: MAX_STEPS, model };
    let raw: Raw = {};
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        raw = asObject((await directorStep(input, signal, onThink)).result);
        if (parseCalls(raw).length || raw.done === true) break;
      } catch (e) {
        if (signal.aborted || attempt === 1) throw e;
      }
    }

    if (Array.isArray(raw.plan)) {
      plan = (raw.plan as Raw[]).slice(0, 8).map((p) => ({ title: str(p.title, 70), done: p.done === true })).filter((p) => p.title);
    }
    let calls = parseCalls(raw);
    if (!calls.length && !artifacts.length) calls = seedCalls(goal);
    else if (!calls.length && raw.done !== true) calls = artifacts.filter((a) => a.score == null).slice(0, 4).map((a) => ({ tool: 'review' as ToolName, args: { artifact: a.id } }));
    const thinkMs = Date.now() - t0;
    const trace = { reasoning: reasoning || undefined, thinkMs };
    if (!calls.length && raw.done !== true) {
      update((a) => ({ ...a, thinking: false, live: undefined, endedAt: Date.now(), plan: plan.map((p) => ({ ...p, done: true })), steps: [...a.steps, { id: uid(), thought: str(raw.thought, 400) || 'Wrapping up.', calls: [], ...trace }] }));
      return str(raw.final, 12000) || summary(artifacts);
    }

    const stepId = uid();
    const traced: ToolCall[] = calls.map((c) => ({ id: uid(), tool: c.tool, label: labelFor(c.tool, c.args, artifacts), status: 'running', startedAt: Date.now() }));
    update((a) => ({ ...a, thinking: false, live: undefined, plan, steps: [...a.steps, { id: stepId, thought: str(raw.thought, 400) || (calls.length > 1 ? `Running ${calls.length} tools at once.` : ''), calls: traced, ...trace }] }));

    const patchCall = (id: string, patch: Partial<ToolCall>) =>
      update((a) => ({ ...a, steps: a.steps.map((s) => (s.id === stepId ? { ...s, calls: s.calls.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : s)) }));
    const ctx: Ctx = { goal, model, signal, artifacts, nextId };
    const results = await Promise.allSettled(calls.map((c, i) => runTool(c.tool, c.args, ctx, (chars) => patchCall(traced[i].id, { chars }))));
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError');

    results.forEach((res, i) => {
      const call = traced[i];
      const tool = calls[i].tool;
      if (res.status === 'fulfilled') {
        const art = res.value.artifact;
        if (art) {
          artifacts = artifacts.some((x) => x.id === art.id) ? artifacts.map((x) => (x.id === art.id ? art : x)) : [...artifacts, art];
          call.artifactId = art.id;
        }
        call.status = 'done';
        call.summary = res.value.summary;
        log.push(`${tool}${art ? ` [${art.id} v${art.version}]` : ''}: ${res.value.summary}${tool === 'review' && art?.fixes?.length ? ` | fixes: ${art.fixes.join('; ')}` : ''}`);
      } else {
        call.status = 'error';
        call.summary = (res.reason as Error)?.message ?? 'Tool failed';
        log.push(`${tool} FAILED: ${call.summary}`);
      }
      call.endedAt = Date.now();
    });
    const doneSteps = traced.map((c) => ({ ...c }));
    const snapshot = artifacts;
    update((a) => ({ ...a, artifacts: snapshot, steps: a.steps.map((s) => (s.id === stepId ? { ...s, calls: s.calls.map((c, i) => ({ ...c, ...doneSteps[i] })) } : s)) }));

    if (raw.done === true && (!calls.length || step === MAX_STEPS)) {
      update((a) => ({ ...a, endedAt: Date.now(), plan: a.plan.map((p) => ({ ...p, done: true })) }));
      return str(raw.final, 12000) || 'Done.';
    }
  }

  update((a) => ({ ...a, endedAt: Date.now() }));
  return summary(artifacts);
}

function summary(artifacts: Artifact[]) {
  const lines = artifacts.map((a) => `- **${a.title}** (${a.kind}, v${a.version}${a.score ? `, scored ${a.score}/10` : ''})`);
  return `Here is where the work stands:\n\n${lines.join('\n') || '- No artifacts were produced.'}\n\nOpen any card above in its studio, or ask me to keep refining.`;
}
