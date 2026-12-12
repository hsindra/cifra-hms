import { NextRequest, NextResponse } from 'next/server';
import { listPads, savePads } from '@/lib/store';
import { keyPitch, type PadFile } from '@/lib/pads';

/** Registra um arquivo no timbre (o áudio em si já foi pro Blob pelo
 * navegador, ou ficou só no aparelho — url null). Mesmo tom substitui. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const b = await req.json().catch(() => ({}));
    if (typeof b?.id !== 'string' || typeof b?.key !== 'string' || keyPitch(b.key) === null) {
      return NextResponse.json({ error: 'Arquivo inválido.' }, { status: 400 });
    }
    const file: PadFile = {
      id: b.id,
      key: b.key,
      url: typeof b.url === 'string' ? b.url : null,
      name: typeof b.name === 'string' ? b.name : 'pad',
      size: typeof b.size === 'number' ? b.size : 0,
      contentType: typeof b.contentType === 'string' ? b.contentType : 'audio/mpeg',
      uploadedAt: Date.now(),
    };
    const pads = await listPads();
    const pad = pads.find((p) => p.id === params.id);
    if (!pad) return NextResponse.json({ error: 'Pad não encontrado.' }, { status: 404 });
    pad.files = [...pad.files.filter((f) => f.id !== file.id), file];
    await savePads(pads);
    return NextResponse.json({ pad });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
