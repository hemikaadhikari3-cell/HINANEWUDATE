import { useCallback, useEffect, useRef, useState } from 'react';
import { streamAgent } from '@/lib/agent';
import { runDirector } from '@/lib/director';
import { load, save } from '@/lib/storage';
import { uid, type AgentRun, type Attachment, type Conversation, type Depth, type Message, type Run, type RunEvent } from '@/lib/types';

const KEY = 'hina.conversations';

const persistable = (cs: Conversation[]) =>
  cs.map((c) => ({
    ...c,
    messages: c.messages.map((m) => ({
      ...m,
      attachments: m.attachments?.map((a) => ({ ...a, dataUrl: a.dataUrl && a.dataUrl.length < 400_000 ? a.dataUrl : undefined })),
    })),
  }));

const titleFrom = (text: string) => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > 48 ? t.slice(0, 46) + '…' : t || 'Untitled session';
};

export function useConversations() {
  const [conversations, setConversations] = useState<Conversation[]>(() => load<Conversation[]>(KEY, []));
  const [activeId, setActiveId] = useState<string | null>(() => conversations[0]?.id ?? null);
  const [streamingId, setStreamingId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const pending = useRef('');
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (!streamingId) save(KEY, persistable(conversations));
  }, [conversations, streamingId]);

  const active = conversations.find((c) => c.id === activeId) ?? null;

  const patchMessage = useCallback((convId: string, msgId: string, fn: (m: Message) => Message) => {
    setConversations((cs) =>
      cs.map((c) => (c.id === convId ? { ...c, updatedAt: Date.now(), messages: c.messages.map((m) => (m.id === msgId ? fn(m) : m)) } : c)),
    );
  }, []);

  const run = useCallback(
    async (convId: string, history: Message[], model: string, depth: Depth, agentMode = false) => {
      const assistantId = uid();
      const r: Run = { id: uid(), model, depth, startedAt: Date.now(), status: 'running', events: [], chunks: 0 };
      const agent: AgentRun | undefined = agentMode ? { plan: [], steps: [], artifacts: [], thinking: true } : undefined;
      const assistant: Message = { id: assistantId, role: 'assistant', content: '', run: r, agent, createdAt: Date.now() };
      setConversations((cs) => cs.map((c) => (c.id === convId ? { ...c, messages: [...history, assistant], updatedAt: Date.now() } : c)));
      setStreamingId(assistantId);

      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let sawCompleted = false;
      let sawError = false;
      let sawPartial = false;

      let thinkBuf = '';
      const flush = () => {
        frame.current = null;
        const text = pending.current;
        const thought = thinkBuf;
        if (!text && !thought) return;
        pending.current = '';
        thinkBuf = '';
        const now = Date.now();
        patchMessage(convId, assistantId, (m) => {
          if (!m.run) return { ...m, content: m.content + text };
          const r = { ...m.run, chunks: m.run.chunks + (text ? 1 : 0) };
          if (thought) {
            r.thinking = (r.thinking ?? '') + thought;
            r.thinkStart ??= now;
          }
          if (text && r.thinkStart && !r.thinkEnd) r.thinkEnd = now;
          return { ...m, content: m.content + text, run: r };
        });
      };
      const schedule = () => {
        if (frame.current == null) frame.current = requestAnimationFrame(flush);
      };
      const pushEvent = (e: RunEvent) => patchMessage(convId, assistantId, (m) => ({ ...m, run: m.run && { ...m.run, events: [...m.run.events, e] } }));

      try {
        if (agentMode) {
          pushEvent({ kind: 'stage', stage: 'understanding', detail: 'Agent mode · planning with tools', at: Date.now() });
          const final = await runDirector(history, model, ctrl.signal, (fn) =>
            patchMessage(convId, assistantId, (m) => (m.agent ? { ...m, agent: fn(m.agent) } : m)),
          );
          pushEvent({ kind: 'stage', stage: 'completed', at: Date.now() });
          patchMessage(convId, assistantId, (m) => ({
            ...m,
            content: final,
            agent: m.agent && { ...m.agent, thinking: false, live: undefined, endedAt: m.agent.endedAt ?? Date.now() },
            run: m.run && { ...m.run, status: 'completed', endedAt: Date.now() },
          }));
          return;
        }
        await streamAgent(history, { model, depth, signal: ctrl.signal }, {
          onDelta: (t) => {
            pending.current += t;
            schedule();
          },
          onThink: (t) => {
            thinkBuf += t;
            schedule();
          },
          onEvent: (e) => {
            if (e.kind === 'stage' && e.stage === 'completed') sawCompleted = true;
            if (e.kind === 'error') sawError = true;
            if (e.kind === 'partial') sawPartial = true;
            pushEvent(e);
          },
          onModel: (id, lite) => patchMessage(convId, assistantId, (m) => ({ ...m, run: m.run && { ...m.run, model: id, lite } })),
        });
        flush();
        const status: Run['status'] = sawError ? 'error' : sawPartial ? 'partial' : sawCompleted ? 'completed' : 'partial';
        patchMessage(convId, assistantId, (m) => ({ ...m, run: m.run && { ...m.run, status, endedAt: Date.now() } }));
      } catch (err) {
        flush();
        const cancelled = ctrl.signal.aborted;
        patchMessage(convId, assistantId, (m) => ({
          ...m,
          agent: m.agent && { ...m.agent, thinking: false, live: undefined, endedAt: m.agent.endedAt ?? Date.now() },
          run: m.run && {
            ...m.run,
            status: cancelled ? 'cancelled' : 'error',
            endedAt: Date.now(),
            events: [...m.run.events, { kind: cancelled ? 'cancelled' : 'error', detail: cancelled ? 'Stopped by you' : (err as Error).message, at: Date.now() }],
          },
        }));
      } finally {
        if (frame.current != null) cancelAnimationFrame(frame.current);
        frame.current = null;
        abortRef.current = null;
        setStreamingId(null);
      }
    },
    [patchMessage],
  );

  const send = useCallback(
    (content: string, attachments: Attachment[], model: string, depth: Depth, agentMode = false) => {
      const user: Message = { id: uid(), role: 'user', content, attachments, createdAt: Date.now() };
      let convId = activeId;
      let history: Message[];
      if (!active) {
        convId = uid();
        history = [user];
        setConversations((cs) => [{ id: convId!, title: titleFrom(content), messages: history, updatedAt: Date.now() }, ...cs]);
        setActiveId(convId);
      } else {
        history = [...active.messages, user];
      }
      void run(convId!, history, model, depth, agentMode);
    },
    [active, activeId, run],
  );

  const retry = useCallback(
    (assistantId: string, model: string, depth: Depth) => {
      if (!active) return;
      const idx = active.messages.findIndex((m) => m.id === assistantId);
      if (idx < 1) return;
      const target = active.messages[idx];
      void run(active.id, active.messages.slice(0, idx), model, depth, !!target.agent);
    },
    [active, run],
  );

  const branchFrom = useCallback(
    (messageId: string) => {
      if (!active) return;
      const idx = active.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const id = uid();
      setConversations((cs) => [
        { id, title: `${active.title} · branch`, messages: active.messages.slice(0, idx + 1), updatedAt: Date.now() },
        ...cs,
      ]);
      setActiveId(id);
    },
    [active],
  );

  const editAndResend = useCallback(
    (messageId: string, content: string, model: string, depth: Depth, agentMode = false) => {
      if (!active) return;
      const idx = active.messages.findIndex((m) => m.id === messageId);
      if (idx < 0) return;
      const edited = { ...active.messages[idx], content, id: uid() };
      void run(active.id, [...active.messages.slice(0, idx), edited], model, depth, agentMode);
    },
    [active, run],
  );

  return {
    conversations,
    active,
    streamingId,
    select: setActiveId,
    newConversation: () => setActiveId(null),
    remove: (id: string) => {
      setConversations((cs) => cs.filter((c) => c.id !== id));
      if (id === activeId) setActiveId(null);
    },
    rename: (id: string, title: string) => setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, title } : c))),
    togglePin: (id: string) => setConversations((cs) => cs.map((c) => (c.id === id ? { ...c, pinned: !c.pinned } : c))),
    send,
    retry,
    branchFrom,
    editAndResend,
    stop: () => abortRef.current?.abort(),
  };
}

export type ConversationsApi = ReturnType<typeof useConversations>;
