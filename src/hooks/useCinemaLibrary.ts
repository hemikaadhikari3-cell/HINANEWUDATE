import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type FavoriteKind = 'transition' | 'title' | 'look' | 'stack' | 'stock';
export type PresetKind = 'title' | 'finish';

export interface SavedPreset {
  id: string;
  kind: PresetKind;
  name: string;
  data: unknown;
  created_at: string;
}

/** Favorites and user presets for the Cinema library, persisted in the database. */
export function useCinemaLibrary() {
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [presets, setPresets] = useState<SavedPreset[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const favRef = useRef(favorites);
  favRef.current = favorites;

  useEffect(() => {
    let alive = true;
    (async () => {
      const [f, p] = await Promise.all([
        supabase.from('cinema_favorites').select('resource_id').limit(5000),
        supabase.from('cinema_presets').select('id, kind, name, data, created_at').order('created_at', { ascending: false }).limit(500),
      ]);
      if (!alive) return;
      if (f.error || p.error) {
        setStatus('error');
        setError('Favorites and saved presets could not be loaded. The library still works, but stars and presets will not be saved.');
        return;
      }
      setFavorites(new Set((f.data ?? []).map((r) => String(r.resource_id))));
      setPresets((p.data ?? []) as SavedPreset[]);
      setStatus('ready');
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggleFavorite = useCallback(async (id: string, kind: FavoriteKind) => {
    const had = favRef.current.has(id);
    setFavorites((s) => {
      const n = new Set(s);
      if (had) n.delete(id);
      else n.add(id);
      return n;
    });
    const res = had ? await supabase.from('cinema_favorites').delete().eq('resource_id', id) : await supabase.from('cinema_favorites').upsert({ resource_id: id, kind }, { onConflict: 'resource_id' });
    if (res.error) {
      setFavorites((s) => {
        const n = new Set(s);
        if (had) n.add(id);
        else n.delete(id);
        return n;
      });
      setError('That star could not be saved. Check your connection and try again.');
    }
  }, []);

  const savePreset = useCallback(async (kind: PresetKind, name: string, data: unknown) => {
    const { data: row, error: e } = await supabase.from('cinema_presets').insert({ kind, name: name.trim().slice(0, 80) || 'Untitled preset', data }).select('id, kind, name, data, created_at').maybeSingle();
    if (e || !row) {
      setError('The preset could not be saved. Try again.');
      return false;
    }
    setPresets((ps) => [row as SavedPreset, ...ps]);
    return true;
  }, []);

  const deletePreset = useCallback(async (id: string) => {
    const { error: e } = await supabase.from('cinema_presets').delete().eq('id', id);
    if (e) {
      setError('The preset could not be deleted. Try again.');
      return;
    }
    setPresets((ps) => ps.filter((p) => p.id !== id));
  }, []);

  return { favorites, presets, status, error, clearError: () => setError(''), toggleFavorite, savePreset, deletePreset };
}

export type CinemaLibraryApi = ReturnType<typeof useCinemaLibrary>;
