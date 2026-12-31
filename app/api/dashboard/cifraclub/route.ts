import { NextRequest, NextResponse } from 'next/server';
import { fetchTopGospel, type TopSong } from '@/lib/cifraclub';
import { getCached, setCached } from '@/lib/store';

export const dynamic = 'force-dynamic';

const CACHE_KEY = 'cifraclub-top-gospel';
const CACHE_SECONDS = 6 * 60 * 60;

interface Cached {
  songs: TopSong[];
  fetchedAt: number;
}

// Mais acessadas (gospel) do Cifra Club pro Dashboard. Guardada por 6h no
// Redis — a lista muda devagar e cada busca gasta a raspagem. ?refresh=1
// busca de novo.
export async function GET(req: NextRequest) {
  const refresh = req.nextUrl.searchParams.get('refresh') === '1';
  try {
    if (!refresh) {
      const cached = await getCached<Cached>(CACHE_KEY).catch(() => null);
      if (cached?.songs?.length) return NextResponse.json({ ...cached, cached: true });
    }
    const { songs, via, tried } = await fetchTopGospel(20);
    if (!songs.length) {
      return NextResponse.json(
        { error: 'Não consegui ler a lista do Cifra Club agora.', tried },
        { status: 502 }
      );
    }
    const value: Cached = { songs, fetchedAt: Date.now() };
    await setCached(CACHE_KEY, value, CACHE_SECONDS).catch(() => null);
    return NextResponse.json({ ...value, via });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao buscar as mais acessadas.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
