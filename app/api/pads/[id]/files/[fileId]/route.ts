import { NextRequest, NextResponse } from 'next/server';
import { del } from '@vercel/blob';
import { listPads, savePads } from '@/lib/store';
import { keyPitch } from '@/lib/pads';

type Params = { params: { id: string; fileId: string } };

/** Atualiza o tom do arquivo, ou a URL depois de enviar pro Blob um
 * arquivo que estava só no aparelho. */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const b = await req.json().catch(() => ({}));
    const pads = await listPads();
    const file = pads.find((p) => p.id === params.id)?.files.find((f) => f.id === params.fileId);
    if (!file) return NextResponse.json({ error: 'Arquivo não encontrado.' }, { status: 404 });
    if (typeof b?.key === 'string' && keyPitch(b.key) !== null) file.key = b.key;
    if (typeof b?.url === 'string') file.url = b.url;
    await savePads(pads);
    return NextResponse.json({ pad: pads.find((p) => p.id === params.id) });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const pads = await listPads();
    const pad = pads.find((p) => p.id === params.id);
    const file = pad?.files.find((f) => f.id === params.fileId);
    if (!pad || !file) return NextResponse.json({ ok: true });
    if (file.url && process.env.BLOB_READ_WRITE_TOKEN) await del(file.url).catch(() => null);
    pad.files = pad.files.filter((f) => f.id !== file.id);
    await savePads(pads);
    return NextResponse.json({ pad });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
