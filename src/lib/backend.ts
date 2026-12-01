import { load, save } from '@/lib/storage';

const KEY = 'hina.backendUrl';

const normalize = (u: string) => u.trim().replace(/\/+$/, '');

export function getBackendUrl(): string {
  return normalize(load<string>(KEY, '') || (import.meta.env.VITE_HINA_API_URL as string | undefined) || '');
}

export function setBackendUrl(url: string) {
  save(KEY, normalize(url));
}

export function isValidBackendUrl(url: string): boolean {
  try {
    const u = new URL(normalize(url));
    return u.protocol === 'https:' || (u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname));
  } catch {
    return false;
  }
}

export type BackendState = 'off' | 'checking' | 'online' | 'offline';

export async function checkBackend(url: string): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(`${url}/api/v1/health`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ok: false, detail: `The backend answered with error ${res.status}.` };
    let detail = 'Connected';
    try {
      const j = await res.json();
      if (typeof j?.version === 'string') detail = `Connected · v${j.version}`;
    } catch {
      /* health body is optional */
    }
    return { ok: true, detail };
  } catch {
    return { ok: false, detail: 'Could not reach that address. Check it is running and allows requests from this site.' };
  }
}

/** Reads a `data: {json}\n\n` event stream, calling onEvent for every parsed frame. */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (e: Record<string, unknown>) => void) {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const emit = (f: string) => {
    const data = f
      .split('\n')
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .join('\n');
    if (!data) return;
    try {
      onEvent(JSON.parse(data));
    } catch {
      /* malformed frame */
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    const frames = buf.split('\n\n');
    buf = frames.pop() ?? '';
    frames.forEach(emit);
  }
  buf += dec.decode();
  if (buf.trim()) emit(buf);
}

export interface RenderReceipt {
  url: string | null;
  probe: Record<string, string | number>;
}

export async function renderMp4(
  url: string,
  composition: unknown,
  onProgress: (p: number, stage?: string) => void,
  signal: AbortSignal,
): Promise<RenderReceipt> {
  const res = await fetch(`${url}/api/v1/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ composition, format: 'mp4' }),
    signal,
  });
  if (!res.ok || !res.body) {
    let message = `The render server returned error ${res.status}.`;
    try {
      const j = await res.json();
      if (typeof j?.message === 'string') message = j.message;
      else if (typeof j?.detail === 'string') message = j.detail;
    } catch {
      /* non-JSON error */
    }
    throw new Error(message);
  }

  let result: RenderReceipt | null = null;
  let failure: string | null = null;
  await readSse(res.body, (e) => {
    const type = String(e.type ?? e.event ?? '');
    if (type === 'render.progress') {
      const p = Number(e.progress);
      if (isFinite(p)) onProgress(p > 1 ? p / 100 : p, typeof e.stage === 'string' ? e.stage : undefined);
    } else if (type === 'render.completed' || type === 'render.done') {
      const raw = (e.receipt ?? e.ffprobe ?? {}) as Record<string, unknown>;
      const probe: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' || typeof v === 'number') probe[k] = v;
      result = { url: typeof e.url === 'string' ? e.url : typeof e.download_url === 'string' ? e.download_url : null, probe };
    } else if (type === 'render.failed' || type === 'error') {
      failure = String(e.message ?? e.detail ?? 'The render failed.');
    }
  });
  if (failure) throw new Error(failure);
  if (!result) throw new Error('The render server closed the connection before finishing.');
  return result;
}
