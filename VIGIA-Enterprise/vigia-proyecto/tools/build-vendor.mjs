// Genera los archivos de 1-frontend/vendor a partir de las dependencias instaladas.
// Uso: npm run build:vendor
import { build } from 'esbuild';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';

const raiz = new URL('..', import.meta.url).pathname;
const destino = join(raiz, '1-frontend', 'vendor');

await build({
  entryPoints: [join(raiz, 'vendor-src', 'medicion.js')],
  bundle: true, minify: true, format: 'iife', platform: 'browser',
  outfile: join(destino, 'medicion.min.js'),
});
await build({
  entryPoints: [join(raiz, 'vendor-src', 'busqueda-difusa.js')],
  bundle: true, minify: true, format: 'iife', platform: 'browser',
  outfile: join(destino, 'busqueda-difusa.min.js'),
});

const copias = [
  ['node_modules/pdf-lib/dist/pdf-lib.min.js', 'pdf-lib.min.js'],
  ['node_modules/xlsx/dist/xlsx.full.min.js', 'xlsx.full.min.js'],
  ['node_modules/frappe-gantt/dist/frappe-gantt.umd.js', 'frappe-gantt.umd.js'],
  ['node_modules/frappe-gantt/dist/frappe-gantt.css', 'frappe-gantt.css'],
];
for (const [origen, nombre] of copias) {
  copyFileSync(join(raiz, origen), join(destino, nombre));
}
console.log('vendor generado en 1-frontend/vendor');
