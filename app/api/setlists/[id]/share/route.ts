import { NextRequest, NextResponse } from 'next/server';
import { getSetlist, upsertSetlistShare, type SetlistShareView } from '@/lib/store';

function flags(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => typeof v === 'boolean')
      .slice(0, 500)
  ) as Record<string, boolean>;
}

// Cria/atualiza o link público do setlist (exige login, como as outras
// rotas) com as opções de apresentação atuais — ver lib/store.ts.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const body = await req.json().catch(() => null);
  try {
    const setlist = await getSetlist(params.id);
    if (!setlist) return NextResponse.json({ error: 'Setlist não encontrado.' }, { status: 404 });
    const view: SetlistShareView = {
      grau: body?.grau !== false,
      hideComments: body?.hideComments === true,
      percent: body?.percent === true,
      songGrau: flags(body?.songGrau),
      songHideComments: flags(body?.songHideComments),
      songPercent: flags(body?.songPercent),
    };
    const share = await upsertSetlistShare(setlist.id, view);
    return NextResponse.json({ token: share.token, path: `/p/${share.token}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Erro ao compartilhar o setlist.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
