'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cargarConfig } = require('../2-backend/src/config');
const { crearServidor } = require('../2-backend/src/server');

function configDePrueba(extra = {}) {
  const datosDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-test-'));
  return cargarConfig({ DATA_DIR: datosDir, ...extra });
}

async function levantar(cfg) {
  const servidor = crearServidor(cfg);
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return { servidor, base: `http://127.0.0.1:${servidor.address().port}` };
}

const ESTADO_VALIDO = {
  obras: [{ id: 'o1', name: 'Puente Norte' }],
  lugares: [],
  entradas: [],
};

describe('configuración', () => {
  test('usa valores por defecto', () => {
    const cfg = cargarConfig({});
    assert.equal(cfg.puerto, 3000);
    assert.equal(cfg.tokenApi, null);
    assert.equal(cfg.maxCuerpoBytes, 60 * 1024 * 1024);
  });

  test('rechaza un puerto inválido', () => {
    assert.throws(() => cargarConfig({ PORT: 'abc' }), /PORT/);
  });

  test('rechaza una clave de acceso demasiado corta', () => {
    assert.throws(() => cargarConfig({ API_TOKEN: 'corta' }), /API_TOKEN/);
  });

  test('es inmutable', () => {
    const cfg = cargarConfig({});
    assert.throws(() => {
      'use strict';
      cfg.puerto = 1;
    });
  });
});

describe('API sin clave', () => {
  let ctx;
  before(async () => {
    ctx = await levantar(configDePrueba());
  });
  after(() => ctx.servidor.close());

  test('salud responde ok', async () => {
    const r = await fetch(`${ctx.base}/api/salud`);
    const cuerpo = await r.json();
    assert.equal(r.status, 200);
    assert.equal(cuerpo.ok, true);
    assert.equal(cuerpo.claveRequerida, false);
  });

  test('sin datos, estado es null', async () => {
    const cuerpo = await (await fetch(`${ctx.base}/api/estado`)).json();
    assert.equal(cuerpo.estado, null);
  });

  test('rechaza un estado sin lista de obras', async () => {
    const r = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lugares: [] }),
    });
    assert.equal(r.status, 400);
  });

  test('guarda un estado válido y lo devuelve', async () => {
    const put = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ESTADO_VALIDO),
    });
    assert.equal(put.status, 200);
    const get = await (await fetch(`${ctx.base}/api/estado`)).json();
    assert.equal(get.estado.obras[0].name, 'Puente Norte');
  });

  test('rechaza un nombre de acción inválido', async () => {
    const r = await fetch(`${ctx.base}/api/accion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'Borrar Todo!' }),
    });
    assert.equal(r.status, 400);
  });

  test('registra una acción válida y la lista', async () => {
    const r = await fetch(`${ctx.base}/api/accion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'fotos', detalle: { obra: 'o1' } }),
    });
    assert.equal(r.status, 200);
    const lista = await (await fetch(`${ctx.base}/api/acciones?limite=5`)).json();
    assert.equal(lista.acciones[0].accion, 'fotos');
  });

  test('rechaza un límite fuera de rango', async () => {
    const r = await fetch(`${ctx.base}/api/acciones?limite=9999`);
    assert.equal(r.status, 400);
  });

  test('ruta de API inexistente responde 404 en JSON', async () => {
    const r = await fetch(`${ctx.base}/api/no-existe`);
    assert.equal(r.status, 404);
    assert.equal((await r.json()).ok, false);
  });

  test('JSON mal formado responde 400', async () => {
    const r = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{no json',
    });
    assert.equal(r.status, 400);
  });
});

describe('API con clave de acceso', () => {
  const CLAVE = 'clave-de-prueba-123456';
  let ctx;
  before(async () => {
    ctx = await levantar(configDePrueba({ API_TOKEN: CLAVE }));
  });
  after(() => ctx.servidor.close());

  test('la salud indica que se requiere clave', async () => {
    const cuerpo = await (await fetch(`${ctx.base}/api/salud`)).json();
    assert.equal(cuerpo.claveRequerida, true);
  });

  test('escribir sin clave responde 401', async () => {
    const r = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ESTADO_VALIDO),
    });
    assert.equal(r.status, 401);
  });

  test('escribir con clave incorrecta responde 401', async () => {
    const r = await fetch(`${ctx.base}/api/accion`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer otra-clave-no-valida-xx' },
      body: JSON.stringify({ accion: 'fotos' }),
    });
    assert.equal(r.status, 401);
  });

  test('escribir con la clave correcta funciona', async () => {
    const r = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CLAVE}` },
      body: JSON.stringify(ESTADO_VALIDO),
    });
    assert.equal(r.status, 200);
  });

  test('leer sin clave responde 401', async () => {
    const r = await fetch(`${ctx.base}/api/estado`);
    assert.equal(r.status, 401);
  });
});

describe('límite de tamaño', () => {
  let ctx;
  before(async () => {
    ctx = await levantar(configDePrueba({ MAX_BODY_MB: '1' }));
  });
  after(() => ctx.servidor.close());

  test('una petición mayor al límite responde 413', async () => {
    const grande = JSON.stringify({ obras: [], relleno: 'x'.repeat(2 * 1024 * 1024) });
    const r = await fetch(`${ctx.base}/api/estado`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: grande,
    });
    assert.equal(r.status, 413);
  });
});

describe('archivos estáticos', () => {
  let ctx;
  before(async () => {
    ctx = await levantar(configDePrueba());
  });
  after(() => ctx.servidor.close());

  test('la raíz sirve la interfaz', async () => {
    const r = await fetch(`${ctx.base}/`);
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.match(html, /VIGIA/);
    assert.match(r.headers.get('content-type'), /text\/html/);
  });

  test('sirve el CSS y el JavaScript', async () => {
    assert.equal((await fetch(`${ctx.base}/css/app.css`)).status, 200);
    assert.equal((await fetch(`${ctx.base}/js/app.js`)).status, 200);
    assert.equal((await fetch(`${ctx.base}/js/motor.js`)).status, 200);
  });

  test('bloquea el recorrido de carpetas', async () => {
    const r = await fetch(`${ctx.base}/%2e%2e/package.json`);
    assert.ok([403, 404].includes(r.status), `estado ${r.status}`);
  });

  test('un archivo inexistente responde 404', async () => {
    assert.equal((await fetch(`${ctx.base}/no-existe.js`)).status, 404);
  });
});

describe('bitácora legal inmutable, migración y respaldo', () => {
  const { migrar, verificarBitacora } = require('../2-backend/src/servicios/estado');
  const { ErrorHttp } = require('../2-backend/src/utilidades/errores');

  const base = () => ({
    obras: [{ id: 'o1', name: 'Puente' }],
    lugares: [],
    entradas: [{ id: 'e1', act: 'Acta inicial', fecha: '2026-01-01T10:00:00.000Z' }],
  });

  test('no permite eliminar una entrada ya registrada', () => {
    const nuevo = base();
    nuevo.entradas = [];
    assert.throws(() => verificarBitacora(base(), nuevo), ErrorHttp);
  });

  test('no permite cambiar una entrada ya registrada', () => {
    const nuevo = base();
    nuevo.entradas[0].act = 'Texto alterado';
    assert.throws(() => verificarBitacora(base(), nuevo), /no permite modificar/);
  });

  test('sí permite agregar entradas nuevas', () => {
    const nuevo = base();
    nuevo.entradas.push({ id: 'e2', act: 'Nueva', fecha: '2026-01-02T10:00:00.000Z' });
    assert.doesNotThrow(() => verificarBitacora(base(), nuevo));
  });

  test('la migración lleva los datos al esquema vigente', () => {
    const migrado = migrar({ obras: [], entradas: [] });
    assert.equal(migrado.esquema, 2);
    assert.ok(Array.isArray(migrado.lugares));
  });

  test('el servidor rechaza por la API borrar una entrada registrada', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const inicial = { obras: [{ id: 'o1', name: 'Puente' }], lugares: [], entradas: [{ id: 'e1', fecha: '2026-01-01T10:00:00.000Z', act: 'x' }] };
      await fetch(`${ctx.base}/api/estado`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(inicial),
      });
      const sinEntrada = { ...inicial, entradas: [] };
      const r = await fetch(`${ctx.base}/api/estado`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sinEntrada),
      });
      assert.equal(r.status, 409);
      const guardado = await (await fetch(`${ctx.base}/api/estado`)).json();
      assert.equal(guardado.estado.entradas.length, 1, 'la entrada sigue guardada');
    } finally {
      ctx.servidor.close();
    }
  });

  test('se crea una copia de respaldo del día al guardar', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      await fetch(`${ctx.base}/api/estado`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ obras: [{ id: 'o1', name: 'A' }], entradas: [] }),
      });
      await fetch(`${ctx.base}/api/estado`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ obras: [{ id: 'o1', name: 'B' }], entradas: [] }),
      });
      const carpeta = path.join(cfg.datosDir, 'respaldos');
      const copias = fs.readdirSync(carpeta).filter((n) => /^estado-\d{4}-\d{2}-\d{2}\.json$/.test(n));
      assert.equal(copias.length, 1);
    } finally {
      ctx.servidor.close();
    }
  });
});

describe('cadena de firmas verificada en el servidor', () => {
  const crypto = require('crypto');
  const { verificarCadena } = require('../2-backend/src/servicios/estado');
  const firmar = (registro, previo) => {
    const r = { ...registro, hashAnterior: previo };
    r.hash = crypto.createHash('sha256').update(JSON.stringify(r), 'utf8').digest('hex');
    return r;
  };
  const base = { id: 'e1', fecha: '2026-01-01T10:00:00.000Z', act: 'Registro', obra: 'o1', estado: 'Aprobado' };

  test('acepta una cadena válida', () => {
    const e1 = firmar(base, 'INICIO');
    const e2 = firmar({ ...base, id: 'e2', act: 'Segundo' }, e1.hash);
    assert.doesNotThrow(() => verificarCadena({ entradas: [e1, e2] }));
  });

  test('rechaza una entrada alterada', () => {
    const e1 = firmar(base, 'INICIO');
    const alterada = { ...e1, act: 'Texto cambiado' };
    assert.throws(() => verificarCadena({ entradas: [alterada] }), /alterada/);
  });

  test('rechaza una cadena rota', () => {
    const e1 = firmar(base, 'INICIO');
    const e2 = firmar({ ...base, id: 'e2' }, 'otro-hash');
    assert.throws(() => verificarCadena({ entradas: [e1, e2] }), /cadena/);
  });

  test('las entradas sin firma no se verifican', () => {
    assert.doesNotThrow(() => verificarCadena({ entradas: [{ ...base }] }));
  });
});

describe('motores de servidor: esquema, correo y resumen', () => {
  const { errorDeEsquema } = require('../2-backend/src/utilidades/esquema');
  const { resumenVencimientos, configurado, enviarAviso } = require('../2-backend/src/servicios/correo');

  test('el esquema rechaza una obra sin nombre', () => {
    assert.match(errorDeEsquema({ obras: [{ id: 'o1' }] }), /name/);
  });

  test('el esquema acepta un estado válido con campos adicionales', () => {
    assert.equal(errorDeEsquema({ obras: [{ id: 'o1', name: 'A', extra: 1 }], lugares: [], entradas: [] }), null);
  });

  test('el resumen incluye solo vencimientos de 7 días o menos', () => {
    const hoy = new Date(2026, 0, 10);
    const estado = { obras: [{ name: 'Puente', vencimientos: [
      { tipo: 'Seguro', nombre: 'Póliza', fecha: '2026-01-13' },
      { tipo: 'Permiso', nombre: 'Lejano', fecha: '2026-03-01' },
    ] }] };
    const lineas = resumenVencimientos(estado, hoy);
    assert.equal(lineas.length, 1);
    assert.match(lineas[0], /Póliza/);
  });

  test('sin configuración de correo no intenta enviar', async () => {
    const correo = { host: '', puerto: 587, destinatarios: [], remitente: '' };
    assert.equal(configurado(correo), false);
    const r = await enviarAviso(correo, 'x', 'y');
    assert.equal(r.enviado, false);
  });

  test('la ruta de correo responde 503 si no está configurada', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const r = await fetch(`${ctx.base}/api/avisos/correo`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      assert.equal(r.status, 503);
    } finally {
      ctx.servidor.close();
    }
  });
});

describe('lecturas protegidas con la clave de acceso', () => {
  test('leer el estado sin clave responde 401 cuando hay clave configurada', async () => {
    const cfg = configDePrueba({ API_TOKEN: 'clave-de-prueba-de-16-o-mas' });
    const ctx = await levantar(cfg);
    try {
      const sin = await fetch(`${ctx.base}/api/estado`);
      assert.equal(sin.status, 401);
      const con = await fetch(`${ctx.base}/api/estado`, { headers: { Authorization: 'Bearer clave-de-prueba-de-16-o-mas' } });
      assert.equal(con.status, 200);
    } finally {
      ctx.servidor.close();
    }
  });

  test('listar acciones sin clave responde 401 cuando hay clave configurada', async () => {
    const cfg = configDePrueba({ API_TOKEN: 'clave-de-prueba-de-16-o-mas' });
    const ctx = await levantar(cfg);
    try {
      const r = await fetch(`${ctx.base}/api/acciones`);
      assert.equal(r.status, 401);
    } finally {
      ctx.servidor.close();
    }
  });
});

describe('inicio de sesión con usuarios y roles', () => {
  const j = (r) => r.json();
  const post = (ctx, ruta, cuerpo, token) => fetch(`${ctx.base}${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(cuerpo),
  });

  test('sin usuarios se puede crear el primer administrador, y luego ya no', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const estado = await j(await fetch(`${ctx.base}/api/sesion/estado`));
      assert.equal(estado.hayUsuarios, false);
      const r = await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1', nombre: 'Ing. Admin' });
      assert.equal(r.status, 201);
      const again = await post(ctx, '/api/sesion/primer-admin', { usuario: 'otro', clave: 'clave-segura-2' });
      assert.equal(again.status, 409);
    } finally {
      ctx.servidor.close();
    }
  });

  test('la contraseña se guarda cifrada, no en texto plano', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' });
      const archivo = fs.readFileSync(path.join(cfg.datosDir, 'usuarios.json'), 'utf8');
      assert.ok(!archivo.includes('clave-segura-1'));
      assert.ok(archivo.includes('scrypt$'));
    } finally {
      ctx.servidor.close();
    }
  });

  test('el inicio de sesión acepta la clave correcta y rechaza la incorrecta', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' });
      const mala = await post(ctx, '/api/sesion', { usuario: 'admin', clave: 'otra-clave' });
      assert.equal(mala.status, 401);
      const buena = await post(ctx, '/api/sesion', { usuario: 'admin', clave: 'clave-segura-1' });
      assert.equal(buena.status, 200);
      const datos = await j(buena);
      assert.ok(datos.token.length >= 40);
      const yo = await fetch(`${ctx.base}/api/sesion`, { headers: { Authorization: `Bearer ${datos.token}` } });
      assert.equal(yo.status, 200);
      assert.equal((await j(yo)).rol, 'admin');
    } finally {
      ctx.servidor.close();
    }
  });

  test('tras 5 intentos fallidos el usuario queda bloqueado temporalmente', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' });
      for (let i = 0; i < 5; i++) await post(ctx, '/api/sesion', { usuario: 'admin', clave: 'mala-clave' });
      const bloqueado = await post(ctx, '/api/sesion', { usuario: 'admin', clave: 'clave-segura-1' });
      assert.equal(bloqueado.status, 429);
    } finally {
      ctx.servidor.close();
    }
  });

  test('sin sesión no se leen ni escriben datos', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' });
      assert.equal((await fetch(`${ctx.base}/api/estado`)).status, 401);
      const put = await fetch(`${ctx.base}/api/estado`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.equal(put.status, 401);
    } finally {
      ctx.servidor.close();
    }
  });

  test('un cliente puede leer pero no modificar, y solo el administrador crea usuarios', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const admin = await j(await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' }));
      const creado = await post(ctx, '/api/usuarios', { usuario: 'cliente1', clave: 'clave-cliente-1', nombre: 'Cliente', rol: 'cliente' }, admin.token);
      assert.equal(creado.status, 201);
      const cli = await j(await post(ctx, '/api/sesion', { usuario: 'cliente1', clave: 'clave-cliente-1' }));
      assert.equal((await fetch(`${ctx.base}/api/estado`, { headers: { Authorization: `Bearer ${cli.token}` } })).status, 200);
      const escribe = await fetch(`${ctx.base}/api/estado`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cli.token}` }, body: '{"obras":[]}' });
      assert.equal(escribe.status, 403);
      const usuarios = await post(ctx, '/api/usuarios', { usuario: 'otro', clave: 'clave-otro-1', rol: 'residente' }, cli.token);
      assert.equal(usuarios.status, 403);
    } finally {
      ctx.servidor.close();
    }
  });

  test('cerrar sesión invalida el token', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const admin = await j(await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1' }));
      await post(ctx, '/api/sesion/salir', {}, admin.token);
      assert.equal((await fetch(`${ctx.base}/api/sesion`, { headers: { Authorization: `Bearer ${admin.token}` } })).status, 401);
    } finally {
      ctx.servidor.close();
    }
  });

  test('no se acepta una clave de menos de 8 caracteres', async () => {
    const cfg = configDePrueba();
    const ctx = await levantar(cfg);
    try {
      const r = await post(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'corta' });
      assert.equal(r.status, 400);
    } finally {
      ctx.servidor.close();
    }
  });
});

describe('panel admin: registros y sesion por cookie', () => {
  const postJ = (ctx, ruta, cuerpo, cabeceras = {}) => fetch(`${ctx.base}${ruta}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...cabeceras },
    body: JSON.stringify(cuerpo),
  });

  async function iniciarComoAdmin(ctx) {
    const r = await postJ(ctx, '/api/sesion/primer-admin', { usuario: 'admin', clave: 'clave-segura-1', nombre: 'Admin' });
    const cookie = r.headers.get('set-cookie') || '';
    return { cookie, token: (await r.json()).token };
  }

  test('el inicio de sesion entrega una cookie HttpOnly y SameSite', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      const { cookie } = await iniciarComoAdmin(ctx);
      assert.match(cookie, /vigia_sesion=/);
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Strict/);
    } finally {
      ctx.servidor.close();
    }
  });

  test('el panel guarda, lee, cambia y borra registros con la cookie del administrador', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      const { cookie } = await iniciarComoAdmin(ctx);
      const h = { Cookie: cookie.split(';')[0] };
      const crear = await (await postJ(ctx, '/admin/actions', { action: 'records.create', args: { collection: 'nexgile_projects', value: { nombre: 'Obra A' } } }, h)).json();
      assert.ok(crear.data.id);
      const lista = await (await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: 'nexgile_projects' } }, h)).json();
      assert.equal(lista.data.records.length, 1);
      assert.equal(lista.data.records[0].value.nombre, 'Obra A');
      await postJ(ctx, '/admin/actions', { action: 'records.replace', args: { collection: 'nexgile_projects', id: crear.data.id, value: { nombre: 'Obra B' } } }, h);
      const tras = await (await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: 'nexgile_projects' } }, h)).json();
      assert.equal(tras.data.records[0].value.nombre, 'Obra B');
      await postJ(ctx, '/admin/actions', { action: 'records.delete', args: { collection: 'nexgile_projects', id: crear.data.id } }, h);
      const vacia = await (await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: 'nexgile_projects' } }, h)).json();
      assert.equal(vacia.data.records.length, 0);
    } finally {
      ctx.servidor.close();
    }
  });

  test('sin sesion el panel no accede a los registros ni a la pagina', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      await iniciarComoAdmin(ctx);
      const r = await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: 'nexgile_projects' } });
      assert.equal(r.status, 401);
      const pagina = await fetch(`${ctx.base}/admin/`, { redirect: 'manual' });
      assert.equal(pagina.status, 302);
    } finally {
      ctx.servidor.close();
    }
  });

  test('un cliente no accede al panel admin', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      const { token } = await iniciarComoAdmin(ctx);
      await postJ(ctx, '/api/usuarios', { usuario: 'cliente2', clave: 'clave-cliente-2', nombre: 'Cliente', rol: 'cliente' }, { Authorization: `Bearer ${token}` });
      const login = await (await postJ(ctx, '/api/sesion', { usuario: 'cliente2', clave: 'clave-cliente-2' })).json();
      const r = await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: 'nexgile_projects' } }, { Authorization: `Bearer ${login.token}` });
      assert.equal(r.status, 403);
    } finally {
      ctx.servidor.close();
    }
  });

  test('una accion desconocida se rechaza', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      const { token } = await iniciarComoAdmin(ctx);
      const r = await postJ(ctx, '/admin/actions', { action: 'records.borrar_todo', args: {} }, { Authorization: `Bearer ${token}` });
      assert.equal(r.status, 400);
    } finally {
      ctx.servidor.close();
    }
  });

  test('el nombre de coleccion invalido se rechaza', async () => {
    const ctx = await levantar(configDePrueba());
    try {
      const { token } = await iniciarComoAdmin(ctx);
      const r = await postJ(ctx, '/admin/actions', { action: 'records.list', args: { collection: '../../secreto' } }, { Authorization: `Bearer ${token}` });
      assert.equal(r.status, 400);
    } finally {
      ctx.servidor.close();
    }
  });
});
