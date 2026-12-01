import { useEffect, useRef, useState } from 'react';
import { compSize, type Comp } from '@/motion/model';
import { renderFrame, type RenderCache } from '@/motion/render';

export default function Viewport({ comp, time, safe }: { comp: Comp; time: number; safe: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cache = useRef<RenderCache>({});
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [fontsReady, setFontsReady] = useState(0);
  const { W, H } = compSize(comp.aspect);

  useEffect(() => {
    document.fonts.ready.then(() => setFontsReady((n) => n + 1));
    Promise.all(['300 40px "Space Grotesk"', '700 40px "Space Grotesk"', '500 20px "JetBrains Mono"'].map((f) => document.fonts.load(f))).then(() => setFontsReady((n) => n + 1));
  }, []);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect;
      const ar = W / H;
      const w = Math.min(width, height * ar);
      setBox({ w, h: w / ar });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !box.w) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(box.w * dpr), ph = Math.round(box.h * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw;
      c.height = ph;
    }
    renderFrame(c.getContext('2d')!, comp, time, cache.current);
  }, [comp, time, box, fontsReady]);

  return (
    <div ref={wrap} className="relative flex h-full w-full items-center justify-center">
      <div className="relative shadow-[0_30px_80px_-30px_rgb(0_0_0/0.7)]" style={{ width: box.w, height: box.h }}>
        <canvas ref={canvas} className="block h-full w-full" aria-label={`Composition preview of “${comp.title}”`} role="img" />
        {safe && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute inset-[5%] border border-dashed border-white/20" />
            <div className="absolute inset-[10%] border border-dashed border-white/10" />
            <div className="absolute left-1/2 top-1/2 h-4 w-px -translate-x-1/2 -translate-y-1/2 bg-white/30" />
            <div className="absolute left-1/2 top-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 bg-white/30" />
          </div>
        )}
      </div>
    </div>
  );
}
