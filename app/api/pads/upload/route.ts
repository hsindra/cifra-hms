import { NextRequest, NextResponse } from 'next/server';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';

/**
 * Envio direto do navegador pro Vercel Blob (sem passar o áudio pelo
 * servidor, que limita o corpo a ~4,5 MB): aqui só se gera o token de envio.
 * A rota está atrás do login (middleware), então só quem está logado envia.
 */
export async function POST(req: NextRequest) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json(
      { error: 'Vercel Blob não configurado no projeto (BLOB_READ_WRITE_TOKEN).' },
      { status: 503 }
    );
  }
  try {
    const body = (await req.json()) as HandleUploadBody;
    const result = await handleUpload({
      request: req,
      body,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ['audio/*'],
        maximumSizeInBytes: 150 * 1024 * 1024,
        addRandomSuffix: true,
      }),
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
}
