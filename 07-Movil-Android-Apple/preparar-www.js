/* Prepara www/ para Android y Apple desde la MISMA app publica.
   No crea otra interfaz: copia 01-Publica/index.html y 03-Compartido.
   La configuracion publica (Supabase) se baja del servidor real para
   que el login funcione dentro de la app nativa. */
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');

const raiz = path.join(__dirname, '..');
const publica = path.join(raiz, '02-Frontend', '01-Publica', 'index.html');
const compartido = path.join(raiz, '02-Frontend', '03-Compartido');
const www = path.join(__dirname, 'www');
const destinoCompartido = path.join(www, '03-Compartido');
const SERVIDOR = 'https://vigia-sio1.onrender.com';

fs.mkdirSync(destinoCompartido, { recursive: true });
fs.copyFileSync(publica, path.join(www, 'index.html'));
for (const nombre of fs.readdirSync(compartido)) {
  fs.copyFileSync(path.join(compartido, nombre),
    path.join(destinoCompartido, nombre));
}
console.log('www listo: index.html + 03-Compartido');

function bajarConfig() {
  return new Promise((resolve) => {
    https.get(SERVIDOR + '/03-Compartido/01-configuracion.js', (res) => {
      let datos = '';
      res.on('data', (c) => { datos += c; });
      res.on('end', () => {
        if (res.statusCode === 200 && datos.includes('VIGIA_CONFIG')) {
          fs.writeFileSync(
            path.join(destinoCompartido, '01-configuracion.js'), datos);
          console.log('Configuracion publica bajada del servidor real.');
        } else {
          console.log('Aviso: no se pudo bajar la configuracion; ' +
            'revisa el login antes de compilar.');
        }
        resolve();
      });
    }).on('error', () => {
      console.log('Aviso: sin red para bajar la configuracion; ' +
        'revisa el login antes de compilar.');
      resolve();
    });
  });
}
bajarConfig();
