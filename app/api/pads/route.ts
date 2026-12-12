import { NextRequest, NextResponse } from 'next/server';
import { listPads, newPadId, savePads } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** Lista os timbres de pad. `blobConfigured` diz se os arquivos podem ir
 * pro Vercel Blob (senão ficam só no aparelho em que foram carregados). */
export async function GET() {
  try {
    const pads = await listPads();
    // Só os nomes das variáveis presentes (nunca os valores), pra o aviso da
    // tela dizer o que falta configurar no Vercel.
    const blobEnv = {
      readWriteToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      storeId: Boolean(process.env.BLOB_STORE_ID),
    };
    return NextResponse.json({ pads, blobConfigured: blobEnv.readWriteToken, blobEnv });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'Dê um nome ao pad.' }, { status: 400 });
    const pads = await listPads();
    if (pads.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: 'Já existe um pad com esse nome.' }, { status: 409 });
    }
    const pad = { id: newPadId(), name, files: [], createdAt: Date.now() };
    await savePads([...pads, pad]);
    return NextResponse.json({ pad });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
