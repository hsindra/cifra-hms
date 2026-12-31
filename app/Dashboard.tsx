'use client';

import { useEffect, useMemo, useState } from 'react';
import type { SavedSong, Setlist } from '@/lib/store';

interface TopSong {
  rank: number;
  title: string;
  artist: string;
  url: string;
}

type Period = 'all' | '90' | '30';

/** Card aberto em "Ver top 50" (null = Dashboard com os 3 cards). */
export type DashDetail = 'setlists' | 'opens' | 'cifra' | 'never';

const PREVIEW = 5;

const DAY = 24 * 60 * 60 * 1000;

function normTitle(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/**
 * Dashboard (menu ☰): músicas mais usadas nos setlists, mais abertas (1 vez
 * por dia) e as mais acessadas (gospel) do Cifra Club, com números rápidos
 * no topo. Tocar numa música abre ela.
 */
export default function Dashboard({
  songs,
  setlists,
  onOpenSong,
  onOpenUrl,
  detail,
  onDetail,
}: {
  songs: SavedSong[] | null;
  setlists: Setlist[] | null;
  onOpenSong: (song: SavedSong) => void;
  onOpenUrl: (url: string) => void;
  detail: DashDetail | null;
  onDetail: (d: DashDetail | null) => void;
}) {
  const [period, setPeriod] = useState<Period>('all');
  const [top, setTop] = useState<TopSong[] | null>(null);
  const [topError, setTopError] = useState<string | null>(null);
  const [topLoading, setTopLoading] = useState(false);
  const [topFetchedAt, setTopFetchedAt] = useState<number | null>(null);

  async function loadTop() {
    setTopLoading(true);
    setTopError(null);
    try {
      const res = await fetch('/api/dashboard/cifraclub');
      const data = await res.json();
      if (!res.ok) {
        setTopError(data.error || 'Não consegui carregar a lista do Cifra Club.');
        return;
      }
      setTop(data.songs);
      setTopFetchedAt(data.fetchedAt ?? null);
    } catch {
      setTopError('Falha de rede ao carregar a lista do Cifra Club.');
    } finally {
      setTopLoading(false);
    }
  }

  useEffect(() => {
    loadTop();
  }, []);

  const byId = useMemo(() => new Map((songs ?? []).map((s) => [s.id, s])), [songs]);

  // Quantos setlists (no período) têm cada música, e o mais recente deles.
  const setlistRanking = useMemo(() => {
    const since = period === 'all' ? 0 : Date.now() - Number(period) * DAY;
    const counts = new Map<string, { count: number; last: number }>();
    for (const sl of setlists ?? []) {
      if (sl.createdAt < since) continue;
      const ids = new Set(sl.items.map((it) => it.songId).filter(Boolean));
      for (const id of ids) {
        const c = counts.get(id) ?? { count: 0, last: 0 };
        c.count += 1;
        c.last = Math.max(c.last, sl.createdAt);
        counts.set(id, c);
      }
    }
    return [...counts.entries()]
      .map(([id, c]) => ({ song: byId.get(id), ...c }))
      .filter((r): r is { song: SavedSong; count: number; last: number } => !!r.song)
      .sort((a, b) => b.count - a.count || b.last - a.last)
      .slice(0, 50);
  }, [setlists, byId, period]);

  const openRanking = useMemo(
    () =>
      (songs ?? [])
        .filter((s) => (s.openCount ?? 0) > 0)
        .sort((a, b) => (b.openCount ?? 0) - (a.openCount ?? 0) || (b.lastAccessedAt ?? 0) - (a.lastAccessedAt ?? 0))
        .slice(0, 50),
    [songs]
  );

  const stats = useMemo(() => {
    const inSetlist = new Set((setlists ?? []).flatMap((sl) => sl.items.map((it) => it.songId)));
    const never = (songs ?? [])
      .filter((s) => !inSetlist.has(s.id))
      .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'));
    return {
      songs: songs?.length ?? 0,
      setlists: setlists?.length ?? 0,
      never: never.length,
      neverList: never,
    };
  }, [songs, setlists]);

  // Música do Cifra Club que já está salva (mesmo link ou mesmo título).
  const savedFor = (t: TopSong): SavedSong | undefined => {
    const path = t.url.replace(/^https?:\/\/[^/]+/, '').toLowerCase();
    return (songs ?? []).find(
      (s) =>
        (s.sourceUrl && s.sourceUrl.replace(/^https?:\/\/[^/]+/, '').toLowerCase() === path) ||
        normTitle(s.title) === normTitle(t.title)
    );
  };

  const loading = songs === null || setlists === null;

  return (
    <div className="dashboard">
      {!detail && <h2 className="dash-title">Dashboard</h2>}

      {!detail && (
      <div className="dash-stats">
        <div className="dash-stat">
          <b>{loading ? '–' : stats.songs}</b>
          <span>músicas</span>
        </div>
        <div className="dash-stat">
          <b>{loading ? '–' : stats.setlists}</b>
          <span>setlists</span>
        </div>
        <button
          type="button"
          className="dash-stat dash-stat-button"
          onClick={() => onDetail('never')}
          disabled={loading || stats.never === 0}
        >
          <b>{loading ? '–' : stats.never}</b>
          <span>nunca num setlist ›</span>
        </button>
      </div>
      )}

      {detail === 'never' && (
        <section className="dash-card">
          <div className="dash-card-head">
            <h3>Nunca num setlist · {stats.never}</h3>
          </div>
          <ol className="dash-list">
            {stats.neverList.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onOpenSong(s)}>
                  <span className="dash-main">
                    <span className="dash-song">{s.title}</span>
                    {s.artist && <span className="dash-sub">{s.artist}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {(!detail || detail === 'setlists') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3>{detail ? 'Top 50 · mais usadas nos setlists' : 'Mais usadas nos setlists'}</h3>
          <div className="dash-period" role="radiogroup" aria-label="Período">
            {(
              [
                ['all', 'Tudo'],
                ['90', '3 meses'],
                ['30', '1 mês'],
              ] as [Period, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={period === value}
                className={period === value ? 'active' : ''}
                onClick={() => setPeriod(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {loading ? (
          <p className="meta">Carregando…</p>
        ) : setlistRanking.length === 0 ? (
          <p className="meta">Nenhuma música em setlist nesse período.</p>
        ) : (
          <ol className="dash-list">
            {setlistRanking.slice(0, detail ? 50 : PREVIEW).map((r, k) => (
              <li key={r.song.id}>
                <button type="button" onClick={() => onOpenSong(r.song)}>
                  <span className="dash-rank">{k + 1}</span>
                  <span className="dash-main">
                    <span className="dash-song">{r.song.title}</span>
                    <span className="dash-sub">
                      {r.song.artist ? `${r.song.artist} · ` : ''}última: {shortDate(r.last)}
                    </span>
                  </span>
                  <span className="dash-count">
                    {r.count}
                    <small>{r.count === 1 ? 'setlist' : 'setlists'}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {!detail && setlistRanking.length > PREVIEW && (
          <button type="button" className="dash-more" onClick={() => onDetail('setlists')}>
            Ver top 50
          </button>
        )}
      </section>
      )}

      {(!detail || detail === 'opens') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3>{detail ? 'Top 50 · mais abertas por você' : 'Mais abertas por você'}</h3>
        </div>
        {loading ? (
          <p className="meta">Carregando…</p>
        ) : openRanking.length === 0 ? (
          <p className="meta">Ainda sem dados — começa a contar a partir de agora.</p>
        ) : (
          <ol className="dash-list">
            {openRanking.slice(0, detail ? 50 : PREVIEW).map((s, k) => (
              <li key={s.id}>
                <button type="button" onClick={() => onOpenSong(s)}>
                  <span className="dash-rank">{k + 1}</span>
                  <span className="dash-main">
                    <span className="dash-song">{s.title}</span>
                    <span className="dash-sub">
                      {s.artist ? `${s.artist} · ` : ''}
                      {s.lastAccessedAt ? `última: ${shortDate(s.lastAccessedAt)}` : ''}
                    </span>
                  </span>
                  <span className="dash-count">
                    {s.openCount}
                    <small>{s.openCount === 1 ? 'dia' : 'dias'}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
        {!detail && openRanking.length > PREVIEW && (
          <button type="button" className="dash-more" onClick={() => onDetail('opens')}>
            Ver top 50
          </button>
        )}
      </section>
      )}

      {(!detail || detail === 'cifra') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3>{detail ? 'Top 50 · em alta no Cifra Club' : 'Em alta no Cifra Club · gospel'}</h3>
        </div>
        {topFetchedAt && <p className="dash-note">Atualizada em {new Date(topFetchedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}.</p>}
        {topLoading && !top ? (
          <p className="meta">Carregando do Cifra Club…</p>
        ) : topError && !top ? (
          <p className="error">{topError}</p>
        ) : (
          <ol className="dash-list">
            {(top ?? []).slice(0, detail ? 50 : PREVIEW).map((t) => {
              const saved = savedFor(t);
              return (
                <li key={t.url}>
                  <button type="button" onClick={() => (saved ? onOpenSong(saved) : onOpenUrl(t.url))}>
                    <span className="dash-rank">{t.rank}</span>
                    <span className="dash-main">
                      <span className="dash-song">{t.title}</span>
                      <span className="dash-sub">{t.artist}</span>
                    </span>
                    {saved ? (
                      <span className="dash-badge">você tem</span>
                    ) : (
                      <span className="dash-badge dash-badge-import">importar</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {!detail && (top?.length ?? 0) > PREVIEW && (
          <button type="button" className="dash-more" onClick={() => onDetail('cifra')}>
            Ver top 50
          </button>
        )}
      </section>
      )}
    </div>
  );
}
