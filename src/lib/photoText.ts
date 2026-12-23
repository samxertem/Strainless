// Reads the text in photos and screenshots, on the device and without the internet
// (Tesseract, with its files in public/ocr). Everything here loads on first use.

import type { Worker } from 'tesseract.js';
import { cleanPhoto } from './photoClean';
import { mergeReadings, type Word } from './photoWords';

/** Long edge while reading; small screenshots are enlarged to it, camera photos reduced. */
const LONG_EDGE = 2000;
const IDLE_MS = 45_000;

let worker: Promise<Worker> | null = null;
let idle: number | undefined;
let queue: Promise<unknown> = Promise.resolve();

function reader(): Promise<Worker> {
  worker ??= (async () => {
    const { createWorker, OEM } = (await import('tesseract.js')).default;
    const at = (file: string) => new URL(`/ocr/${file}`, location.href).href;
    return createWorker('tur', OEM.LSTM_ONLY, {
      workerPath: at('worker.min.js'), workerBlobURL: false, corePath: at('core.wasm.js'), langPath: at('').replace(/\/$/, ''), gzip: false, cacheMethod: 'none',
      errorHandler: (e: unknown) => console.warn('photo reader', e),
    });
  })();
  worker.catch(() => { worker = null; });
  return worker;
}

/** Makes sure photos can be read here at all. */
export async function loadReader(): Promise<void> {
  window.clearTimeout(idle);
  await reader();
  restLater();
}

/** Frees the reader's memory once nothing was read for a while. */
function restLater() {
  window.clearTimeout(idle);
  idle = window.setTimeout(() => {
    const old = worker;
    worker = null;
    void old?.then((w) => w.terminate(), () => {});
  }, IDLE_MS);
}

interface Sheet { canvas: HTMLCanvasElement; cellAround: ReturnType<typeof cleanPhoto>['cellAround'] }

/** The picture on a canvas, straightened by `angle`, with only its letters left. */
function sheet(image: ImageBitmap, angle: number): Sheet {
  const scale = Math.min(3, LONG_EDGE / Math.max(image.width, image.height));
  const w = Math.round(image.width * scale);
  const h = Math.round(image.height * scale);
  const sin = Math.abs(Math.sin(angle));
  const cos = Math.abs(Math.cos(angle));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * cos + h * sin);
  canvas.height = Math.round(w * sin + h * cos);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  // The corners that turning leaves empty get the picture's own edge colour.
  g.drawImage(image, 0, 0, 1, 1, 0, 0, canvas.width, canvas.height);
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate(angle);
  g.drawImage(image, -w / 2, -h / 2, w, h);
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height);
  const { letters, cellAround } = cleanPhoto(pixels.data, canvas.width, canvas.height);
  const page = g.createImageData(canvas.width, canvas.height); // the original stays: cells are found by their colour
  letters.forEach((v, i) => { page.data.fill(v, i * 4, i * 4 + 3); page.data[i * 4 + 3] = 255; });
  g.putImageData(page, 0, 0);
  return { canvas, cellAround };
}

async function pass(w: Worker, canvas: HTMLCanvasElement, mode: string, findAngle: boolean): Promise<{ words: Word[]; angle: number }> {
  await w.setParameters({ tessedit_pageseg_mode: mode as never });
  const { data } = await w.recognize(canvas, findAngle ? { rotateAuto: true } : {}, { blocks: true, text: false });
  const words = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words.map((x) => ({ text: x.text, confidence: x.confidence, ...x.bbox })))));
  return { words, angle: data.rotateRadians ?? 0 };
}

const BLOCK = '6';
const SPARSE = '11';
const readable = (words: Word[]) => words.filter((w) => w.confidence > 75 && /[\p{L}\d]{3}/u.test(w.text)).length;

async function read(data: ArrayBuffer | ImageBitmap, thorough: boolean): Promise<Word[]> {
  const image = data instanceof ImageBitmap ? data : await createImageBitmap(new Blob([data]));
  try {
    const w = await reader();
    let turned = 0;
    let page = sheet(image, 0);
    let first = await pass(w, page.canvas, BLOCK, true);
    if (thorough && readable(first.words) < 4) {
      // Hardly a word: the photo may lie on its side.
      for (const angle of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
        const other = sheet(image, angle);
        const words = await pass(w, other.canvas, BLOCK, true);
        if (readable(words.words) > readable(first.words) + 3) { page = other; first = words; turned = angle; break; }
      }
    }
    if (Math.abs(first.angle) > 0.004) {
      page = sheet(image, turned + first.angle);
      first = await pass(w, page.canvas, BLOCK, false);
    }
    if (!thorough) return first.words;
    const second = await pass(w, page.canvas, SPARSE, false);
    return mergeReadings(first.words, second.words).map((x) => ({ ...x, cell: page.cellAround(x) }));
  } finally {
    image.close();
    restLater();
  }
}

/**
 * The words in a photo. `thorough` reads it twice, tries it sideways and finds table cells, for
 * schedules; without it once is enough, for search. Photos are read one after the other.
 */
export function readPhoto(data: ArrayBuffer | ImageBitmap, thorough: boolean): Promise<Word[]> {
  window.clearTimeout(idle);
  const mine = queue.then(() => read(data, thorough));
  queue = mine.catch(() => {});
  return mine;
}
