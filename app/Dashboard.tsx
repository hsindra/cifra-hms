'use client';

import { useEffect, useMemo, useState } from 'react';
import type { SavedSong, Setlist } from '@/lib/store';
import { getHmsKey, timeAndArtist } from '@/lib/chordpro';
import type { SpotifyTrack } from '@/lib/spotifyTop';

interface TopSong {
  rank: number;
  title: string;
  artist: string;
  url: string;
}

type Period = 'all' | '90' | '30';

/** Card aberto em "Ver top 50" (null = Dashboard com os 3 cards). */
export type DashDetail = 'setlists' | 'opens' | 'cifra' | 'spotify' | 'never' | 'nofav' | 'dups';

/** Abas do Dashboard: Destaques (rankings) e Organizar (manutenção). */
export type DashTab = 'top' | 'organize';

/** Nome "normalizado" pra achar duplicadas (igual ao filtro da lista). */
function dupTitleKey(title: string): string {
  return title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Grupos de músicas duplicadas: mesmo nome normalizado ou mesmo link. */
function duplicateGroups(songs: SavedSong[]): SavedSong[][] {
  const parent = songs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byKey = new Map<string, number>();
  songs.forEach((s, i) => {
    for (const key of ['t:' + dupTitleKey(s.title), s.sourceUrl ? 'u:' + s.sourceUrl : '']) {
      if (!key) continue;
      const j = byKey.get(key);
      if (j === undefined) byKey.set(key, i);
      else parent[find(i)] = find(j);
    }
  });
  const groups = new Map<number, SavedSong[]>();
  songs.forEach((s, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), s]);
  });
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.sort((a, b) => (b.lastAccessedAt ?? b.savedAt) - (a.lastAccessedAt ?? a.savedAt)))
    .sort((a, b) => dupTitleKey(a[0].title).localeCompare(dupTitleKey(b[0].title), 'pt-BR'));
}

const PREVIEW = 5;
/** Cifra Club e aba Organizar: 10 no resumo. */
const PREVIEW_ORGANIZE = 10;

const KEY_OPTIONS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const ENHARMONIC: Record<string, string> = { 'C#': 'Db', 'D#': 'Eb', 'F#': 'Gb', 'G#': 'Ab', 'A#': 'Bb' };
/** Mesmo tom (C# = Db…), ignorando o resto ("Am" = "Am"). */
function sameTone(a: string, b: string | undefined): boolean {
  if (!b) return false;
  const norm = (k: string) => k.replace(/^([A-G][#b]?)/, (r) => ENHARMONIC[r] ?? r).replace(/\s.*$/, '');
  return norm(a) === norm(b);
}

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

/** Dia do calendário (Brasília) em número de dias desde 1970. */
function dayNumber(ms: number): number {
  const [y, m, d] = new Date(ms)
    .toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    .split('-')
    .map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

/** "hoje", "ontem", "há 3 dias"… (a partir de 60 dias, em meses/anos). */
function relativeDay(ms: number): string {
  const days = dayNumber(Date.now()) - dayNumber(ms);
  if (days <= 0) return 'hoje';
  if (days === 1) return 'ontem';
  if (days < 60) return `há ${days} dias`;
  const months = Math.round(days / 30);
  if (months < 12) return `há ${months} meses`;
  const years = Math.floor(days / 365);
  return years === 1 ? 'há 1 ano' : `há ${years} anos`;
}

/** Ícone (16px, traço) antes do título de cada card. */
function CardIcon({ name }: { name: 'setlists' | 'opens' | 'never' | 'cifra' | 'spotify' | 'nofav' | 'dups' }) {
  if (name === 'spotify') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="dash-card-icon dash-card-icon-img" src="/icons/spotify.png" alt="" />;
  }
  if (name === 'cifra') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="dash-card-icon dash-card-icon-img" src="/icons/cifraclub.png" alt="" />;
  }
  return (
    <svg className="dash-card-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'setlists' && (
        <>
          <line x1="8" y1="6" x2="21" y2="6" />
          <line x1="8" y1="12" x2="21" y2="12" />
          <line x1="8" y1="18" x2="21" y2="18" />
          <line x1="3" y1="6" x2="3.01" y2="6" />
          <line x1="3" y1="12" x2="3.01" y2="12" />
          <line x1="3" y1="18" x2="3.01" y2="18" />
        </>
      )}
      {name === 'opens' && (
        <>
          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )}
      {name === 'dups' && (
        <>
          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
        </>
      )}
      {name === 'nofav' && (
        <>
          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
          <line x1="2" y1="2" x2="22" y2="22" />
        </>
      )}
      {name === 'never' && (
        <>
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
          <line x1="2" y1="2" x2="22" y2="22" />
        </>
      )}
    </svg>
  );
}

/** Ação da linha (Spotify/Cifra Club): ♪ azul = você já tem (abre a sua);
 * ♪ apagado = ainda não tem (abre como música nova, importando). */
function GoIcon({ saved }: { saved: boolean }) {
  return (
    <span className={saved ? 'dash-go dash-go-saved' : 'dash-go dash-go-new'} aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </svg>
    </span>
  );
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
  onSearchSong,
  detail,
  onDetail,
  tab,
  onTab,
  onSetFavKey,
  onDeleteSong,
}: {
  songs: SavedSong[] | null;
  setlists: Setlist[] | null;
  onOpenSong: (song: SavedSong) => void;
  onOpenUrl: (url: string) => void;
  /** Busca a cifra pelo nome (faixa do Spotify que você ainda não tem). */
  onSearchSong: (query: string) => void;
  detail: DashDetail | null;
  onDetail: (d: DashDetail | null) => void;
  tab: DashTab;
  onTab: (t: DashTab) => void;
  onSetFavKey: (song: SavedSong, key: string) => void;
  onDeleteSong: (song: SavedSong) => void;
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

  // Spotify: playlist escolhida (link colado no card), lida 1 vez por dia.
  const [spot, setSpot] = useState<{ name: string; tracks: SpotifyTrack[]; fetchedAt: number } | null>(null);
  const [spotNeedsLink, setSpotNeedsLink] = useState(false);
  const [spotError, setSpotError] = useState<string | null>(null);
  const [spotLoading, setSpotLoading] = useState(false);
  const [spotEditing, setSpotEditing] = useState(false);
  const [spotLink, setSpotLink] = useState('');

  async function loadSpotify(link?: string) {
    setSpotLoading(true);
    setSpotError(null);
    try {
      const res = link
        ? await fetch('/api/dashboard/spotify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: link }),
          })
        : await fetch('/api/dashboard/spotify');
      const data = await res.json();
      if (data.needsPlaylist) {
        setSpotNeedsLink(true);
        return;
      }
      if (!res.ok) {
        setSpotError(data.error || 'Não consegui carregar a playlist do Spotify.');
        return;
      }
      setSpot({ name: data.name, tracks: data.tracks, fetchedAt: data.fetchedAt });
      setSpotNeedsLink(false);
      setSpotEditing(false);
      setSpotLink('');
    } catch {
      setSpotError('Falha de rede ao carregar a playlist do Spotify.');
    } finally {
      setSpotLoading(false);
    }
  }

  useEffect(() => {
    loadTop();
    loadSpotify();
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
  const savedForTrack = (t: SpotifyTrack): SavedSong | undefined =>
    (songs ?? []).find((s) => normTitle(s.title) === normTitle(t.title));

  const savedFor = (t: TopSong): SavedSong | undefined => {
    const path = t.url.replace(/^https?:\/\/[^/]+/, '').toLowerCase();
    return (songs ?? []).find(
      (s) =>
        (s.sourceUrl && s.sourceUrl.replace(/^https?:\/\/[^/]+/, '').toLowerCase() === path) ||
        normTitle(s.title) === normTitle(t.title)
    );
  };

  // Músicas sem ♥ Tom favorito ({tom_hms}), da acessada mais recentemente
  // pra mais antiga (sem acesso registrado: pela data em que foi salva).
  const noFav = useMemo(
    () =>
      (songs ?? [])
        .filter((s) => !getHmsKey(s.chordpro))
        .sort((a, b) => (b.lastAccessedAt ?? b.savedAt) - (a.lastAccessedAt ?? a.savedAt)),
    [songs]
  );

  const dups = useMemo(() => duplicateGroups(songs ?? []), [songs]);
  const dupCount = dups.reduce((n, g) => n + g.length, 0);

  const loading = songs === null || setlists === null;

  // Qual card aparece: no "Ver top 50"/"Ver todas" só o aberto; senão, os da aba.
  const show = (card: DashDetail, cardTab: DashTab) => (detail ? detail === card : tab === cardTab);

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

      {!detail && (
        <div className="dash-tabs" role="tablist">
          {(
            [
              ['top', 'Destaques'],
              ['organize', 'Organizar'],
            ] as [DashTab, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              className={tab === value ? 'active' : ''}
              onClick={() => onTab(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {detail === 'never' && (
        <section className="dash-card">
          <div className="dash-card-head">
            <h3><CardIcon name="never" />Nunca num setlist</h3>
            <span className="dash-head-count">{stats.never}</span>
          </div>
          <ol className="dash-list">
            {stats.neverList.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onOpenSong(s)}>
                  <span className="dash-main">
                    <span className="dash-song">{s.title}</span>
                    {timeAndArtist(s.chordpro, s.artist) && <span className="dash-sub">{timeAndArtist(s.chordpro, s.artist)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {show('spotify', 'top') && (
        <section className="dash-card">
          <div className="dash-card-head">
            <h3>
              <CardIcon name="spotify" />
              {detail ? 'Top 50 · Spotify' : spot?.name || 'Top Gospel · Spotify'}
            </h3>
            {spot && !spotEditing && (
              <span className="dash-updated">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <polyline points="23 4 23 10 17 10" />
                  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                </svg>
                {new Date(spot.fetchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>
          {spotNeedsLink || spotEditing ? (
            <form
              className="dash-link-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (spotLink.trim()) loadSpotify(spotLink.trim());
              }}
            >
              <p className="dash-note">
                Cole o link da playlist (no Spotify: ⋯ › Compartilhar › Copiar link).
              </p>
              <div className="dash-link-row">
                <input
                  type="url"
                  inputMode="url"
                  placeholder="https://open.spotify.com/playlist/…"
                  value={spotLink}
                  onChange={(e) => setSpotLink(e.target.value)}
                />
                <button type="submit" disabled={spotLoading || !spotLink.trim()}>
                  {spotLoading ? '…' : 'Usar'}
                </button>
              </div>
              {spotError && <p className="error">{spotError}</p>}
              {spotEditing && (
                <button type="button" className="dash-link-cancel" onClick={() => setSpotEditing(false)}>
                  Cancelar
                </button>
              )}
            </form>
          ) : spotLoading && !spot ? (
            <p className="meta">Carregando do Spotify…</p>
          ) : spotError && !spot ? (
            <>
              <p className="error">{spotError}</p>
              <button type="button" className="dash-more dash-more-muted" onClick={() => setSpotEditing(true)}>
                Trocar playlist
              </button>
            </>
          ) : (
            <ol className="dash-list">
              {(spot?.tracks ?? []).slice(0, detail ? 50 : PREVIEW_ORGANIZE).map((t) => {
                const saved = savedForTrack(t);
                return (
                  <li key={t.url || t.rank}>
                    <button
                      type="button"
                      onClick={() => (saved ? onOpenSong(saved) : onSearchSong(`${t.title} ${t.artist.split(',')[0]}`))}
                    >
                      <span className="dash-rank">{t.rank}</span>
                      <span className="dash-main">
                        <span className="dash-song">{t.title}</span>
                        <span className="dash-sub">{saved ? timeAndArtist(saved.chordpro, t.artist) : t.artist}</span>
                      </span>
                      <GoIcon saved={!!saved} />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          {!detail && !spotEditing && !spotNeedsLink && (spot?.tracks.length ?? 0) > PREVIEW_ORGANIZE && (
            <button type="button" className="dash-more" onClick={() => onDetail('spotify')}>
              Ver top 50
            </button>
          )}
          {detail === 'spotify' && !spotEditing && (
            <button type="button" className="dash-more dash-more-muted" onClick={() => setSpotEditing(true)}>
              Trocar playlist
            </button>
          )}
        </section>
      )}

      {show('cifra', 'top') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3><CardIcon name="cifra" />{detail ? 'Top 50 · em alta no Cifra Club' : 'Em alta no Cifra Club'}</h3>
          {topFetchedAt && (
            <span
              className="dash-updated"
              title={`Atualizado ${new Date(topFetchedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10" />
                <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
              </svg>
              {new Date(topFetchedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>
        {topLoading && !top ? (
          <p className="meta">Carregando do Cifra Club…</p>
        ) : topError && !top ? (
          <p className="error">{topError}</p>
        ) : (
          <ol className="dash-list">
            {(top ?? []).slice(0, detail ? 50 : PREVIEW_ORGANIZE).map((t) => {
              const saved = savedFor(t);
              return (
                <li key={t.url}>
                  <button type="button" onClick={() => (saved ? onOpenSong(saved) : onOpenUrl(t.url))}>
                    <span className="dash-rank">{t.rank}</span>
                    <span className="dash-main">
                      <span className="dash-song">{t.title}</span>
                      <span className="dash-sub">{saved ? timeAndArtist(saved.chordpro, t.artist) : t.artist}</span>
                    </span>
                    <GoIcon saved={!!saved} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {!detail && (top?.length ?? 0) > PREVIEW_ORGANIZE && (
          <button type="button" className="dash-more" onClick={() => onDetail('cifra')}>
            Ver top 50
          </button>
        )}
      </section>
      )}

      {show('setlists', 'top') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3><CardIcon name="setlists" />{detail ? 'Top 50 · mais usadas' : 'Mais usadas nos setlists'}</h3>
          <div className="dash-period" role="group" aria-label="Período">
            {(
              [
                ['90', '3M'],
                ['30', '1M'],
              ] as [Period, string][]
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={period === value}
                title={value === '90' ? 'Últimos 3 meses' : 'Último mês'}
                className={period === value ? 'active' : ''}
                // Nenhum marcado = tudo; tocar no marcado desmarca.
                onClick={() => setPeriod(period === value ? 'all' : value)}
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
                      {timeAndArtist(r.song.chordpro, r.song.artist) ? `${timeAndArtist(r.song.chordpro, r.song.artist)} · ` : ''}<span title={shortDate(r.last)}>{relativeDay(r.last)}</span>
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

      {show('opens', 'top') && (
      <section className="dash-card">
        <div className="dash-card-head">
          <h3><CardIcon name="opens" />{detail ? 'Top 50 · mais abertas por você' : 'Mais abertas por você'}</h3>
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
                      {timeAndArtist(s.chordpro, s.artist) ? `${timeAndArtist(s.chordpro, s.artist)} · ` : ''}
                      {s.lastAccessedAt ? relativeDay(s.lastAccessedAt) : ''}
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

      {show('nofav', 'organize') && (
        <section className="dash-card">
          <div className="dash-card-head">
            <h3>
              <CardIcon name="nofav" />
              Sem tom favorito
            </h3>
            {!loading && <span className="dash-head-count">{noFav.length}</span>}
          </div>
          {loading ? (
            <p className="meta">Carregando…</p>
          ) : noFav.length === 0 ? (
            <p className="meta">Todas as músicas têm tom favorito.</p>
          ) : (
            <ol className="dash-list">
              {noFav.slice(0, detail ? undefined : PREVIEW_ORGANIZE).map((s) => {
                const minor = /m$/.test(s.key) && !/maj$/i.test(s.key) ? 'm' : '';
                return (
                  <li key={s.id} className="dash-row">
                    <button type="button" onClick={() => onOpenSong(s)}>
                      <span className="dash-main">
                        <span className="dash-song">{s.title}</span>
                        <span className="dash-sub">
                          {timeAndArtist(s.chordpro, s.artist) ? `${timeAndArtist(s.chordpro, s.artist)} · ` : ''}
                          {relativeDay(s.lastAccessedAt ?? s.savedAt)}
                        </span>
                      </span>
                    </button>
                    <span className="tom-select tom-select-sm dash-tom" title="Tom original">
                      <strong>{s.key || '—'}</strong>
                    </span>
                    <label className="tom-select tom-select-hms tom-select-sm dash-fav" title="Escolher o tom favorito">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                      </svg>
                      <span className="tom-select-value">—</span>
                      <select
                        className="tom-select-native"
                        aria-label={`Tom favorito de ${s.title}`}
                        value=""
                        onChange={(e) => e.target.value && onSetFavKey(s, e.target.value)}
                      >
                        <option value="">—</option>
                        {KEY_OPTIONS.map((k) => (
                          <option key={k} value={k + minor}>
                            {k + minor}
                            {sameTone(k + minor, s.key) ? ' (original)' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  </li>
                );
              })}
            </ol>
          )}
          {!detail && noFav.length > PREVIEW_ORGANIZE && (
            <button type="button" className="dash-more" onClick={() => onDetail('nofav')}>
              Ver todas
            </button>
          )}
        </section>
      )}

      {show('dups', 'organize') && (
        <section className="dash-card">
          <div className="dash-card-head">
            <h3>
              <CardIcon name="dups" />
              Duplicadas
            </h3>
            {!loading && <span className="dash-head-count">{dupCount}</span>}
          </div>
          {loading ? (
            <p className="meta">Carregando…</p>
          ) : dups.length === 0 ? (
            <p className="meta">Nenhuma música duplicada.</p>
          ) : (
            <ol className="dash-list">
              {dups.slice(0, detail ? undefined : PREVIEW_ORGANIZE).flatMap((g, gi) =>
                g.map((s, k) => (
                  <li key={s.id} className={(k === 0 ? 'dash-dup-first' : 'dash-dup-more') + ' dash-row'}>
                    <button type="button" onClick={() => onOpenSong(s)}>
                      <span className="dash-rank">{k === 0 ? gi + 1 : ''}</span>
                      <span className="dash-main">
                        <span className="dash-song">{s.title}</span>
                        <span className="dash-sub">
                          {timeAndArtist(s.chordpro, s.artist) ? `${timeAndArtist(s.chordpro, s.artist)} · ` : ''}
                          {relativeDay(s.lastAccessedAt ?? s.savedAt)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="dash-trash"
                      aria-label={`Excluir ${s.title}${s.artist ? ` (${s.artist})` : ''}`}
                      title="Excluir"
                      onClick={() => onDeleteSong(s)}
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                      </svg>
                    </button>
                  </li>
                ))
              )}
            </ol>
          )}
          {!detail && dups.length > PREVIEW_ORGANIZE && (
            <button type="button" className="dash-more" onClick={() => onDetail('dups')}>
              Ver todas
            </button>
          )}
        </section>
      )}
    </div>
  );
}
