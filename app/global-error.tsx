'use client';

import AppError from './error';

// Erro no próprio layout raiz: mesma tela, com <html>/<body> próprios.
export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="pt-BR">
      <body style={{ background: '#0f1115', color: '#e8eaed', fontFamily: 'system-ui, sans-serif' }}>
        <AppError {...props} />
      </body>
    </html>
  );
}
