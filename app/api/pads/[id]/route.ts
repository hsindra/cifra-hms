import { NextRequest, NextResponse } from 'next/server';
import { del } from '@vercel/blob';
import { listPads, savePads } from '@/lib/store';

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'Dê um nome ao pad.' }, { status: 400 });
    const pads = await listPads();
    const pad = pads.find((p) => p.id === params.id);
    if (!pad) return NextResponse.json({ error: 'Pad não encontrado.' }, { status: 404 });
    if (pads.some((p) => p.id !== pad.id && p.name.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: 'Já existe um pad com esse nome.' }, { status: 409 });
    }
    pad.name = name;
    await savePads(pads);
    return NextResponse.json({ pad });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const pads = await listPads();
    const pad = pads.find((p) => p.id === params.id);
    if (!pad) return NextResponse.json({ ok: true });
    const urls = pad.files.map((f) => f.url).filter((u): u is string => Boolean(u));
    if (urls.length && process.env.BLOB_READ_WRITE_TOKEN) await del(urls).catch(() => null);
    await savePads(pads.filter((p) => p.id !== params.id));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
