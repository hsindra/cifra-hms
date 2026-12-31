import { NextRequest, NextResponse } from 'next/server';
import { fetchTopGospel, type TopSong } from '@/lib/cifraclub';
import { brazilDay, getCached, setCached } from '@/lib/store';

export const dynamic = 'force-dynamic';

const CACHE_KEY = 'cifraclub-top-gospel-50';
// Guarda por até 2 dias, mas só vale no mesmo dia (Brasília): a primeira
// abertura do Dashboard em cada dia busca a lista de novo.
const CACHE_SECONDS = 2 * 24 * 60 * 60;

interface Cached {
  songs: TopSong[];
  fetchedAt: number;
  day?: string;
}

// Mais acessadas (gospel) do Cifra Club pro Dashboard: atualizada 1 vez por
// dia (a primeira abertura do dia busca; as outras usam a guardada no Redis
// — cada busca gasta a raspagem). ?refresh=1 força buscar de novo.
export async function GET(req: NextRequest) {
  const refresh = req.nextUrl.searchParams.get('refresh') === '1';
  try {
    if (!refresh) {
      const cached = await getCached<Cached>(CACHE_KEY).catch(() => null);
      if (cached?.songs?.length && cached.day === brazilDay(Date.now())) {
        return NextResponse.json({ ...cached, cached: true });
      }
    }
    const { songs, via, tried } = await fetchTopGospel(50);
    if (!songs.length) {
      return NextResponse.json(
        { error: 'Não consegui ler a lista do Cifra Club agora.', tried },
        { status: 502 }
      );
    }
    const value: Cached = { songs, fetchedAt: Date.now(), day: brazilDay(Date.now()) };
    await setCached(CACHE_KEY, value, CACHE_SECONDS).catch(() => null);
    return NextResponse.json({ ...value, via });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao buscar as mais acessadas.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
