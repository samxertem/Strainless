// Copies files that are loaded while the app runs into public/, so nothing comes from the
// internet: pdf.js (fonts, CMaps, image decoders, colour profiles) and the reader for text
// in photos (its worker, engine and language data). Runs before dev/build.
import { cpSync, existsSync, mkdirSync } from 'node:fs';

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  if (existsSync(`node_modules/pdfjs-dist/${dir}`)) cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}

mkdirSync('public/ocr', { recursive: true });
for (const [from, to] of [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'core.wasm.js'],
  // Not named .gz: some tools unpack or rename those on the way into an app.
  ['@tesseract.js-data/tur/4.0.0_best_int/tur.traineddata.gz', 'tur.traineddata'],
]) cpSync(`node_modules/${from}`, `public/ocr/${to}`);
