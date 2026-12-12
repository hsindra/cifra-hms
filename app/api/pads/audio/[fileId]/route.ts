import { NextRequest, NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { listPads } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Entrega o áudio de um pad. O store do Vercel Blob é privado: o navegador
 * não acessa o arquivo direto, só por aqui — e esta rota fica atrás do login
 * (middleware). O aparelho guarda uma cópia depois do primeiro download.
 */
export async function GET(_req: NextRequest, { params }: { params: { fileId: string } }) {
  try {
    const file = (await listPads()).flatMap((p) => p.files).find((f) => f.id === params.fileId);
    if (!file?.url) {
      return NextResponse.json({ error: 'Arquivo não está no servidor.' }, { status: 404 });
    }
    const result = await get(file.url, { access: 'private' });
    if (!result || result.statusCode !== 200) {
      return NextResponse.json({ error: 'Arquivo não encontrado no Blob.' }, { status: 404 });
    }
    return new Response(result.stream, {
      headers: {
        'Content-Type': result.blob.contentType || file.contentType || 'audio/mpeg',
        'Content-Length': String(result.blob.size),
        'Cache-Control': 'private, max-age=31536000, immutable',
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
