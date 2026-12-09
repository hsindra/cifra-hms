'use client';

import { useEffect } from 'react';

/** Erro de carregamento de arquivo do app: acontece quando o PWA ficou aberto
 * numa versão antiga e, depois de um deploy, tenta carregar um pedaço do JS
 * que não existe mais. Recarregar resolve. */
function isStaleBuildError(error: Error): boolean {
  return (
    error.name === 'ChunkLoadError' ||
    /Loading (CSS )?chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
      error.message
    )
  );
}

const RELOAD_KEY = 'cifrax-stale-reload';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = isStaleBuildError(error);

  useEffect(() => {
    console.error(error);
    if (!stale) return;
    // Recarrega uma vez sozinho; se voltar a falhar logo em seguida, mostra a
    // tela em vez de ficar num laço de recargas.
    try {
      const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
      if (Date.now() - last > 30_000) {
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
        window.location.reload();
      }
    } catch {
      window.location.reload();
    }
  }, [error, stale]);

  return (
    <main className="app-error">
      <h1 className="app-brand">
        Cifra<span>X</span>
      </h1>
      <p>{stale ? 'Saiu uma versão nova do app. Recarregando…' : 'Algo deu errado nesta tela.'}</p>
      {!stale && <pre className="app-error-detail">{error.message || String(error)}</pre>}
      <div className="app-error-actions">
        <button type="button" onClick={() => window.location.reload()}>
          Recarregar
        </button>
        {!stale && (
          <button type="button" className="secondary" onClick={() => reset()}>
            Tentar de novo
          </button>
        )}
      </div>
    </main>
  );
}
