import type { Metadata } from 'next';
import { getSetlist, getSetlistShare, getSettings, getSong } from '@/lib/store';
import PublicSetlist, { type PublicSetlistItem } from './PublicSetlist';

// Link público de visualização de um setlist (sem login — liberado no
// middleware). Lê o setlist ao vivo; as opções de apresentação vêm do que
// foi gravado ao compartilhar (ver lib/store.ts → SetlistShare).
export const dynamic = 'force-dynamic';

/** Título e descrição da prévia do link (WhatsApp, iMessage...): o nome do
 * setlist e as músicas, em vez do título genérico do app. */
export async function generateMetadata({
  params,
}: {
  params: { token: string };
}): Promise<Metadata> {
  const robots = { index: false, follow: false };
  const share = await getSetlistShare(params.token).catch(() => null);
  const setlist = share ? await getSetlist(share.setlistId).catch(() => null) : null;
  if (!setlist) return { title: 'Setlist — CifraX', robots };
  const songItems = setlist.items.filter((item) => !item.note);
  const songs = await Promise.all(songItems.map((item) => getSong(item.songId).catch(() => null)));
  const titles = songs.map((song) => song?.title).filter(Boolean) as string[];
  const count = songItems.length === 1 ? '1 música' : `${songItems.length} músicas`;
  const description = titles.length ? `${count}: ${titles.join(' · ')}` : count;
  return {
    title: setlist.name,
    description,
    openGraph: { title: setlist.name, description, siteName: 'CifraX', type: 'website' },
    twitter: { card: 'summary', title: setlist.name, description },
    robots,
  };
}

export default async function PublicSetlistPage({ params }: { params: { token: string } }) {
  const share = await getSetlistShare(params.token).catch(() => null);
  const setlist = share ? await getSetlist(share.setlistId).catch(() => null) : null;
  if (!share || !setlist) {
    return (
      <main>
        <p className="meta">Este link de setlist não existe mais ou é inválido.</p>
      </main>
    );
  }
  const [songs, settings] = await Promise.all([
    Promise.all(
      setlist.items.map((item) => (item.note ? null : getSong(item.songId).catch(() => null)))
    ),
    getSettings(),
  ]);
  const { view } = share;
  const items: PublicSetlistItem[] = setlist.items.map((item, i) => ({
    preferredKey: item.preferredKey,
    note: item.note,
    song: songs[i]
      ? {
          title: songs[i]!.title,
          artist: songs[i]!.artist,
          chordpro: songs[i]!.chordpro,
          sourceUrl: songs[i]!.sourceUrl,
        }
      : null,
    grau: view.songGrau[item.songId] ?? view.grau,
    hideComments: view.songHideComments[item.songId] ?? view.hideComments,
    percent: view.songPercent[item.songId] ?? view.percent,
  }));
  return <PublicSetlist name={setlist.name} items={items} settings={settings} />;
}
