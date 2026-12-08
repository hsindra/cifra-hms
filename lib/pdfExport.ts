/**
 * "Gerar PDF" sem quebra de página: cada página do PDF tem a altura do que
 * vai nela (uma música inteira), em vez de folhas A4 que cortam a música no
 * meio. O conteúdo é a própria apresentação (mesmas fontes, cores e opções),
 * clonada fora da tela em fundo claro e "fotografada" com html2canvas.
 * Só roda no navegador — as bibliotecas são carregadas sob demanda.
 */

/** Largura em que a apresentação é montada pro PDF (px). */
const RENDER_WIDTH = 760;
/** Largura da página no PDF (pt) — a de uma folha A4. */
const PAGE_WIDTH_PT = 595;
/** Limite de altura de página do formato PDF (200 polegadas). */
const MAX_PAGE_HEIGHT_PT = 14400;
/** Teto de pixels de um canvas no Safari/iOS (~16,7 mi), com folga. */
const MAX_CANVAS_PIXELS = 15_000_000;

/** O jsPDF troca largura e altura se a orientação não bater com o formato
 * (uma música curta fica mais larga que alta). */
function orientationOf([width, height]: [number, number]): 'portrait' | 'landscape' {
  return height >= width ? 'portrait' : 'landscape';
}

/**
 * Gera e baixa um PDF em que cada item de `pages` vira uma página: os
 * elementos do item são clonados, nessa ordem, num bloco fora da tela.
 */
export async function exportPagesToPdf(pages: HTMLElement[][], filename: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas'),
    import('jspdf'),
  ]);

  let pdf: InstanceType<typeof jsPDF> | null = null;
  for (const nodes of pages) {
    const container = document.createElement('div');
    container.className = 'pdf-export';
    // Na página, invisível e preso ao topo da tela (o html2canvas mede pela
    // posição na tela); só a cópia que ele fotografa fica visível.
    container.style.cssText = `position:fixed;left:0;top:0;width:${RENDER_WIDTH}px;opacity:0;pointer-events:none;z-index:-1;`;
    for (const node of nodes) container.appendChild(node.cloneNode(true));
    document.body.appendChild(container);
    try {
      const height = container.scrollHeight;
      const scale = Math.min(2, Math.sqrt(MAX_CANVAS_PIXELS / (RENDER_WIDTH * Math.max(height, 1))));
      const canvas = await html2canvas(container, {
        scale,
        backgroundColor: '#ffffff',
        width: RENDER_WIDTH,
        height,
        windowWidth: RENDER_WIDTH,
        windowHeight: height,
        onclone: (doc) => {
          const clone = doc.querySelector<HTMLElement>('.pdf-export');
          if (clone) clone.style.opacity = '1';
        },
      });
      const pageHeightPt = (height * PAGE_WIDTH_PT) / RENDER_WIDTH;
      const image = canvas.toDataURL('image/jpeg', 0.92);
      if (pageHeightPt <= MAX_PAGE_HEIGHT_PT) {
        const size: [number, number] = [PAGE_WIDTH_PT, pageHeightPt];
        if (!pdf) pdf = new jsPDF({ unit: 'pt', format: size, orientation: orientationOf(size) });
        else pdf.addPage(size, orientationOf(size));
        pdf.addImage(image, 'JPEG', 0, 0, PAGE_WIDTH_PT, pageHeightPt);
      } else {
        // Mais alto que o máximo do formato PDF (raríssimo pra uma música):
        // divide em páginas do tamanho máximo, a mesma imagem deslocada.
        for (let top = 0; top < pageHeightPt; top += MAX_PAGE_HEIGHT_PT) {
          const size: [number, number] = [PAGE_WIDTH_PT, Math.min(MAX_PAGE_HEIGHT_PT, pageHeightPt - top)];
          if (!pdf) pdf = new jsPDF({ unit: 'pt', format: size, orientation: orientationOf(size) });
          else pdf.addPage(size, orientationOf(size));
          pdf.addImage(image, 'JPEG', 0, -top, PAGE_WIDTH_PT, pageHeightPt);
        }
      }
    } finally {
      container.remove();
    }
  }
  pdf?.save(filename);
}

/** Nome de arquivo seguro a partir de um título. */
export function pdfFilename(title: string): string {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'cifra';
  return `${base}.pdf`;
}
