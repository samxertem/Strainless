// The legacy build carries its own polyfills. The normal one needs the very newest browser
// engine, which phones that haven't updated in a while don't have.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };

// Copied into public/ by scripts/copy-assets.mjs. Trailing slashes are required.
export const PDF_ASSETS = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
};

/** Long edge of a page drawn for reading; about 170 dots per inch on A4. */
const PICTURE_EDGE = 2000;

/** Pages of a scanned PDF as pictures. `picture` is null for a page with nothing drawn on it from an image. */
export async function openPdfPictures(data: ArrayBuffer): Promise<{ picture: (page: number) => Promise<ImageBitmap | null>; close: () => Promise<void> }> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), ...PDF_ASSETS });
  const doc = await task.promise;
  const images = new Set<number>([pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageMaskXObject, pdfjs.OPS.paintImageXObjectRepeat]);
  return {
    picture: async (index) => {
      const page = await doc.getPage(index + 1);
      try {
        if (!(await page.getOperatorList()).fnArray.some((op) => images.has(op))) return null;
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: PICTURE_EDGE / Math.max(size.width, size.height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
        return await createImageBitmap(canvas);
      } finally {
        page.cleanup();
      }
    },
    close: () => task.destroy(),
  };
}

/** Plain text of every page, for search. Parsing runs in the pdf.js worker. */
export async function readPdfText(data: ArrayBuffer): Promise<string[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), ...PDF_ASSETS });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '')).join(''));
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
