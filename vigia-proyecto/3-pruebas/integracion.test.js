'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const RAIZ = path.resolve(__dirname, '..');
const SERVIDOR = path.join(RAIZ, '2-backend', 'src', 'server.js');

function arrancar(datosDir, puerto) {
  return new Promise((resolver, rechazar) => {
    const proceso = spawn(process.execPath, [SERVIDOR], {
      env: { ...process.env, PORT: String(puerto), DATA_DIR: datosDir, NODE_ENV: 'test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let salida = '';
    proceso.stdout.on('data', (d) => {
      salida += d;
      if (salida.includes('escuchando')) resolver(proceso);
    });
    proceso.stderr.on('data', (d) => (salida += d));
    proceso.on('exit', (codigo) => rechazar(new Error(`El servidor terminó (${codigo}): ${salida}`)));
  });
}

function detener(proceso) {
  return new Promise((r) => {
    proceso.on('exit', r);
    proceso.kill();
  });
}

function puertoLibre() {
  return 30000 + Math.floor(Math.random() * 20000);
}

test('el estado y las acciones persisten tras reiniciar el servidor', async () => {
  const datosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-int-'));
  const puerto = puertoLibre();
  const base = `http://127.0.0.1:${puerto}`;

  let proceso = await arrancar(datosDir, puerto);
  const estado = { obras: [{ id: 'o1', name: 'Edificio Central' }], lugares: [], entradas: [] };
  const put = await fetch(`${base}/api/estado`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(estado),
  });
  assert.equal(put.status, 200);
  const acc = await fetch(`${base}/api/accion`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accion: 'guardar_obra', detalle: { boton: 'Guardar obra' } }),
  });
  assert.equal(acc.status, 200);
  await detener(proceso);

  proceso = await arrancar(datosDir, puerto);
  try {
    const recuperado = await (await fetch(`${base}/api/estado`)).json();
    assert.equal(recuperado.estado.obras[0].name, 'Edificio Central');
    const lista = await (await fetch(`${base}/api/acciones`)).json();
    assert.equal(lista.acciones[0].accion, 'guardar_obra');
  } finally {
    await detener(proceso);
  }
});

test('el servidor arranca con la configuración de Render (puerto y datos)', async () => {
  const datosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-render-'));
  const puerto = puertoLibre();
  const proceso = await arrancar(datosDir, puerto);
  try {
    const salud = await (await fetch(`http://127.0.0.1:${puerto}/api/salud`)).json();
    assert.equal(salud.ok, true);
    assert.ok(fs.existsSync(datosDir), 'la carpeta de datos existe');
  } finally {
    await detener(proceso);
  }
});
