import { FileAudio, FileText, Film, X } from 'lucide-react';
import { uid, type Attachment } from '@/lib/types';

const TEXT_TYPES = /^(text\/|application\/(json|xml|javascript|x-yaml))/;
const TEXT_EXT = /\.(md|txt|csv|json|ts|tsx|js|jsx|py|html|css|sql|yaml|yml|toml|sh)$/i;
const MAX_INLINE = 10 * 1024 * 1024;

const readAs = (file: File, mode: 'text' | 'url') =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    if (mode === 'text') r.readAsText(file);
    else r.readAsDataURL(file);
  });

export async function toAttachment(file: File): Promise<Attachment> {
  const base = { id: uid(), name: file.name, type: file.type, size: file.size };
  if (TEXT_TYPES.test(file.type) || TEXT_EXT.test(file.name)) {
    return { ...base, text: (await readAs(file, 'text')).slice(0, 200_000) };
  }
  if (file.size <= MAX_INLINE) return { ...base, dataUrl: await readAs(file, 'url') };
  return base;
}

const fmtSize = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);

export function AttachmentChip({ a, onRemove }: { a: Attachment; onRemove?: () => void }) {
  const isImg = a.type.startsWith('image/') && a.dataUrl;
  const isVid = a.type.startsWith('video/') && a.dataUrl;
  const Icon = a.type.startsWith('audio/') ? FileAudio : a.type.startsWith('video/') ? Film : FileText;
  return (
    <div className="hairline group relative flex w-44 shrink-0 animate-pop items-center gap-2 overflow-hidden rounded-lg border bg-raised/60 p-1.5 pr-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-bg">
        {isImg ? (
          <img src={a.dataUrl} alt="" className="h-full w-full object-cover" />
        ) : isVid ? (
          <video src={a.dataUrl} muted className="h-full w-full object-cover" />
        ) : (
          <Icon size={16} className="text-dim" />
        )}
      </div>
      <div className="min-w-0">
        <div className="truncate text-xs text-ink">{a.name}</div>
        <div className="font-mono text-[10px] text-faint">{fmtSize(a.size)}</div>
      </div>
      {onRemove && (
        <button
          onClick={onRemove}
          aria-label={`Remove ${a.name}`}
          className="absolute right-1 top-1 rounded bg-bg/80 p-0.5 text-dim opacity-0 transition-opacity duration-[120ms] hover:text-ink group-hover:opacity-100 focus:opacity-100"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

export function AttachmentPreview({ a }: { a: Attachment }) {
  if (a.type.startsWith('image/') && a.dataUrl) return <img src={a.dataUrl} alt={a.name} className="hairline max-h-72 rounded-lg border object-contain" />;
  if (a.type.startsWith('video/') && a.dataUrl) return <video src={a.dataUrl} controls className="hairline max-h-72 rounded-lg border" />;
  if (a.type.startsWith('audio/') && a.dataUrl) return <audio src={a.dataUrl} controls className="w-72" />;
  return <AttachmentChip a={a} />;
}
