'use strict';
/*
 * Nexgile ConstructIQ + VIGIA: backend unico de comunicacion.
 *
 * Sirve las dos apps sin mezclarlas:
 *   /          -> area publica VIGIA (clientes, sesion Supabase)
 *   /privada   -> area privada Nexgile (sesion real del servidor: admin
 *                  principal, personal autorizado o correo Supabase)
 *
 * La publica ya habla este contrato: GET/PUT /api/estado y POST /api/accion
 * con Bearer de Supabase. La privada ya habla records.list/create/replace/
 * delete contra la ruta relativa "actions"; el puente incluido en su HTML
 * lo redirige a POST /api/admin/acciones cuando este servidor la sirve.
 *
 * Este servidor traduce entre ambos mundos:
 *   obra publica  -> proyecto + cliente + documentos + tareas + GPS + auditoria
 *   edicion privada de un proyecto venido de la publica -> actualiza la obra
 *
 * Persistencia: PostgreSQL si existe DATABASE_URL (produccion).
 * Sin DATABASE_URL usa un archivo JSON local solo para desarrollo/pruebas;
 * en produccion (NODE_ENV=production) se niega a arrancar sin base de datos.
 * Ningun secreto vive en el frontend: todo sale de variables de entorno.
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const RAIZ = path.join(__dirname, '..');
const RUTA_PUBLICA = path.join(RAIZ, '02-Frontend', '01-Publica', 'index.html');
const RUTA_PRIVADA = path.join(RAIZ, '02-Frontend', '02-Privada', 'index.html');
const LIMITE_CUERPO = 25 * 1024 * 1024;
const COLECCIONES_SINGLETON = new Set([
  'nexgile_settings', 'nexgile_profile', 'nexgile_payment_method', 'nexgile_notify_config'
]);
/* Colecciones internas: no se listan, editan ni borran desde el panel.
   nexgile_pruebas guarda el mes gratis de cada cliente para que borrar
   su ficha no le regale otro mes. nexgile_respaldos guarda las copias. */
const COLECCIONES_PROTEGIDAS = new Set([
  'nexgile_sesiones_revocadas', 'nexgile_pruebas', 'nexgile_respaldos'
]);
const VERSION = '1.5.0';

function ahora() { return new Date().toISOString(); }
function ahoraCorta() { return ahora().slice(0, 16).replace('T', ' '); }
function hash(texto) { return crypto.createHash('sha256').update(String(texto)).digest('hex'); }
function idCorto(prefijo, semilla) { return prefijo + '-' + hash(semilla).slice(0, 12).toUpperCase(); }
function esObjeto(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function texto(v, max) { return String(v == null ? '' : v).slice(0, max || 500); }
function numero(v, defecto) { const n = Number(v); return Number.isFinite(n) ? n : (defecto || 0); }
function hoyISO() { return ahora().slice(0, 10); }
/* Un mes calendario despues: 19 dic -> 19 ene; 31 ene -> 28/29 feb. */
function sumarUnMes(fechaISO) {
  const f = new Date(String(fechaISO || hoyISO()).slice(0, 10) + 'T12:00:00Z');
  if (Number.isNaN(f.getTime())) return sumarUnMes(hoyISO());
  const dia = f.getUTCDate();
  f.setUTCDate(1);
  f.setUTCMonth(f.getUTCMonth() + 1);
  const ultimo = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
  f.setUTCDate(Math.min(dia, ultimo));
  return f.toISOString().slice(0, 10);
}
/* Cliente en mes gratis: todavia no pago y el admin no lo activo a mano.
   Los clientes viejos con plan Basico y un ano gratis caen aqui y su
   vencimiento real pasa a ser un mes desde su fecha de inicio. */
function esPlanGratis(cliente) {
  if (!cliente) return true;
  if (cliente.ultimoPago || cliente.activacionManual) return false;
  const plan = String(cliente.plan || '').toLowerCase();
  return !plan || plan.includes('prueba') || plan.includes('básico') || plan.includes('basico');
}
async function accesoCliente(almacen, usuario, crearPrueba) {
  const clienteId = idCorto('CL', usuario.id);
  const regCliente = await almacen.getRecord('nexgile_clients', clienteId);
  const regPrueba = await almacen.getRecord('nexgile_pruebas', clienteId);
  const cliente = regCliente ? regCliente.value : null;
  let prueba = regPrueba ? regPrueba.value : null;
  const hoy = hoyISO();
  if (!prueba && esPlanGratis(cliente)) {
    const inicio = String((cliente && (cliente.start || cliente.inicio)) || hoy).slice(0, 10);
    prueba = {
      id: clienteId, usuarioId: usuario.id, email: texto(usuario.email, 200),
      inicio, pruebaHasta: sumarUnMes(inicio), mesesGratis: 1, creadaEn: ahora()
    };
    if (crearPrueba !== false) {
      await almacen.upsertRecord('nexgile_pruebas', clienteId, prueba, 'publica');
    }
  }
  const gratis = !!prueba && esPlanGratis(cliente);
  let vencimiento = String((cliente && cliente.expiry) || '').slice(0, 10);
  if (gratis) vencimiento = prueba.pruebaHasta;
  if (!vencimiento && prueba) vencimiento = prueba.pruebaHasta;
  const estado = String((cliente && cliente.status) || 'Activo');
  const suspendido = /suspend|cancel|inactiv/i.test(estado);
  const vencido = !!vencimiento && vencimiento < hoy;
  return {
    clienteId, cliente, prueba,
    enPrueba: gratis && !vencido,
    pruebaHasta: prueba ? prueba.pruebaHasta : '',
    plan: cliente && cliente.plan ? cliente.plan : 'Prueba gratuita',
    estado, vencimiento, vencido, suspendido,
    permitido: !suspendido && !vencido
  };
}
function mensajeAcceso(acceso) {
  if (acceso.suspendido) {
    return 'Tu cuenta está suspendida. Comunícate con el administrador de VIGIA.';
  }
  if (acceso.prueba && esPlanGratis(acceso.cliente)) {
    return 'Tu mes gratis terminó el ' + acceso.vencimiento +
      '. Renueva en Ajustes > Alquiler de VIGIA para seguir guardando. Tus obras siguen guardadas.';
  }
  return 'Tu plan venció el ' + acceso.vencimiento +
    '. Renueva en Ajustes > Alquiler de VIGIA para seguir guardando. Tus obras siguen guardadas.';
}
function resumenAcceso(acceso) {
  return {
    plan: acceso.plan, enPrueba: acceso.enPrueba, pruebaHasta: acceso.pruebaHasta,
    vencimiento: acceso.vencimiento, vencido: acceso.vencido, permitido: acceso.permitido
  };
}

class ErrorHttp extends Error {
  constructor(status, mensaje) { super(mensaje); this.status = status; }
}

/* ------------------------- monto y coordenadas ------------------------- */
function parseMonto(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
  let s = String(valor || '').trim().replace(/\$/g, '').replace(/\s+/g, '');
  if (!s) return 0;
  let mult = 1;
  const sufijo = s.match(/(mil|m|k)$/i);
  if (sufijo) {
    mult = /^m$/i.test(sufijo[1]) ? 1000000 : 1000;
    s = s.slice(0, -sufijo[1].length);
  }
  if (s.includes('.') && s.includes(',')) {
    // 1.200.000,50 -> 1200000.50 ; 1,200,000.50 -> 1200000.50
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (s.includes(',')) {
    const partes = s.split(',');
    if (partes.length > 2 || (partes.length === 2 && partes[1].length === 3)) s = partes.join('');
    else s = s.replace(',', '.');
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.round(n * mult * 100) / 100 : 0;
}

function parseCoords(obra) {
  const crudo = String((obra && obra.coords) || '').trim();
  const m = crudo.match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (m) {
    const lat = Number(m[1]), lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  const area = obra && Array.isArray(obra.area) ? obra.area : [];
  const puntos = area.map((p) => {
    if (Array.isArray(p)) return { lat: Number(p[0]), lng: Number(p[1]) };
    if (esObjeto(p)) return { lat: Number(p.lat != null ? p.lat : p.latitude), lng: Number(p.lng != null ? p.lng : (p.lon != null ? p.lon : p.longitude)) };
    return null;
  }).filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180);
  if (puntos.length) {
    return {
      lat: puntos.reduce((a, p) => a + p.lat, 0) / puntos.length,
      lng: puntos.reduce((a, p) => a + p.lng, 0) / puntos.length
    };
  }
  return null;
}

const ESTADO_A_STATUS = { 'Activo': 'on-track', 'Pendiente': 'at-risk', 'Crítico': 'delayed', 'Critico': 'delayed' };
const STATUS_A_ESTADO = { 'on-track': 'Activo', 'at-risk': 'Pendiente', 'delayed': 'Crítico' };

/* ------------------------------ almacenes ------------------------------ */
class AlmacenArchivo {
  constructor(ruta) {
    this.ruta = ruta;
    this.tipo = 'archivo-local';
    this.datos = { estados: {}, acciones: [], records: {} };
    this.cola = Promise.resolve();
  }
  async init() {
    try {
      const crudo = fs.readFileSync(this.ruta, 'utf8');
      const parsed = JSON.parse(crudo);
      if (esObjeto(parsed)) this.datos = Object.assign(this.datos, parsed);
    } catch (e) { /* primera vez: arranca vacio */ }
  }
  guardar() {
    const tmp = this.ruta + '.tmp';
    fs.mkdirSync(path.dirname(this.ruta), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.datos));
    fs.renameSync(tmp, this.ruta);
  }
  enSerie(fn) {
    const tarea = this.cola.then(fn, fn);
    this.cola = tarea.catch(() => {});
    return tarea;
  }
  async getEstado(usuarioId) { return this.datos.estados[usuarioId] || null; }
  async putEstado(usuario, estado, versionEsperada) {
    return this.enSerie(() => {
      const actual = this.datos.estados[usuario.id];
      if (actual && versionEsperada !== actual.version) {
        throw new ErrorHttp(409, 'La obra se actualizo en otro dispositivo. Recarga para ver la version mas reciente antes de guardar.');
      }
      const version = (actual ? actual.version : 0) + 1;
      this.datos.estados[usuario.id] = {
        usuarioId: usuario.id, email: usuario.email || '', estado, version, actualizadoEn: ahora()
      };
      this.guardar();
      return { version };
    });
  }
  async tocarEstado(usuarioId, mutador) {
    return this.enSerie(() => {
      const actual = this.datos.estados[usuarioId];
      if (!actual) return null;
      const estado = JSON.parse(JSON.stringify(actual.estado));
      if (mutador(estado) === false) return null;
      actual.estado = estado;
      actual.version += 1;
      actual.actualizadoEn = ahora();
      this.guardar();
      return { version: actual.version };
    });
  }
  async addAccion(usuario, accion) {
    return this.enSerie(() => {
      this.datos.acciones.push({ usuarioId: usuario.id, email: usuario.email || '', accion, creadoEn: ahora() });
      if (this.datos.acciones.length > 5000) this.datos.acciones = this.datos.acciones.slice(-5000);
      this.guardar();
    });
  }
  async listRecords(coleccion, limite) {
    const col = this.datos.records[coleccion] || {};
    return Object.values(col)
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
      .slice(0, limite || 1000);
  }
  async getRecord(coleccion, id) {
    const col = this.datos.records[coleccion] || {};
    return col[id] || null;
  }
  async upsertRecord(coleccion, id, value, origen) {
    return this.enSerie(() => {
      if (!this.datos.records[coleccion]) this.datos.records[coleccion] = {};
      const previo = this.datos.records[coleccion][id];
      const sinCambio = previo && JSON.stringify(previo.value) === JSON.stringify(value);
      const registro = {
        id, collection: coleccion, value,
        origen: (previo && previo.origen) || origen || 'privada',
        created_at: (previo && previo.created_at) || ahora(),
        // Si el cliente resincroniza lo mismo, la fecha no se mueve: asi la
        // campana no vuelve a contar como nueva una incidencia ya vista.
        updated_at: sinCambio ? previo.updated_at : ahora()
      };
      this.datos.records[coleccion][id] = registro;
      this.guardar();
      return registro;
    });
  }
  async listEstados() { return Object.values(this.datos.estados || {}); }
  async listAcciones(limite) { return (this.datos.acciones || []).slice(-(limite || 5000)); }
  async listColecciones() { return Object.keys(this.datos.records || {}); }
  async deleteRecord(coleccion, id) {
    return this.enSerie(() => {
      const col = this.datos.records[coleccion] || {};
      const previo = col[id] || null;
      delete col[id];
      this.guardar();
      return previo;
    });
  }
}


function referenciaSupabase(env, urlDb) {
  const e = env || {};
  if (e.SUPABASE_PROJECT_REF) return String(e.SUPABASE_PROJECT_REF).trim();
  try {
    const host = new URL(String(e.SUPABASE_URL || '')).hostname;
    const parte = host.split('.')[0];
    if (parte && parte !== 'supabase') return parte;
  } catch (_) { /* se intenta con el host de la base */ }
  const m = String(urlDb && urlDb.hostname || '').match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
  return m ? m[1] : '';
}

function normalizarDatabaseUrl(valor, env) {
  let crudo = String(valor || '').trim();
  if (/^DATABASE_URL\s*=/.test(crudo)) crudo = crudo.replace(/^DATABASE_URL\s*=\s*/, '').trim();
  if ((crudo.startsWith('"') && crudo.endsWith('"')) || (crudo.startsWith("'") && crudo.endsWith("'"))) {
    crudo = crudo.slice(1, -1).trim();
  }
  if (!crudo) throw new Error('Falta DATABASE_URL.');
  if (/\[YOUR-PASSWORD\]|\[password\]|YOUR-PASSWORD/i.test(crudo)) {
    throw new Error('DATABASE_URL todavia tiene [YOUR-PASSWORD]. Sustituyelo por la clave de la base de datos de Supabase.');
  }
  let url;
  try { url = new URL(crudo); } catch (_) {
    throw new Error('DATABASE_URL no es una URI valida. Copia la Connection string Session pooler de Supabase y sustituye [YOUR-PASSWORD].');
  }
  if (!/^postgres(ql)?:$/.test(url.protocol)) {
    throw new Error('DATABASE_URL debe empezar con postgresql://');
  }
  let usuario = '';
  let clave = '';
  try {
    usuario = decodeURIComponent(url.username || '');
    clave = decodeURIComponent(url.password || '');
  } catch (_) {
    throw new Error('DATABASE_URL tiene caracteres mal codificados en usuario o clave.');
  }
  if (!usuario || !clave) {
    throw new Error('DATABASE_URL no trae usuario o clave. Usa la URI Session pooler completa de Supabase.');
  }
  if (/^(password|your-password|tu-clave|clave)$/i.test(clave)) {
    throw new Error('DATABASE_URL trae una clave de ejemplo. Pon la clave real de la base de datos de Supabase.');
  }
  const referencia = referenciaSupabase(env, url);
  let usuarioCorregido = false;
  const hostPooler = String((env && env.SUPABASE_POOLER_HOST) || '').trim();
  if (/^db\.[a-z0-9]+\.supabase\.co$/i.test(url.hostname) && hostPooler) {
    url.hostname = hostPooler;
    url.port = '5432';
  }
  if (/\.pooler\.supabase\.com$/i.test(url.hostname) && usuario === 'postgres' && referencia) {
    usuario = 'postgres.' + referencia;
    url.username = usuario;
    usuarioCorregido = true;
  }
  url.searchParams.delete('sslmode');
  url.searchParams.delete('channel_binding');
  return {
    url: url.toString(),
    descripcion: {
      host: url.hostname,
      puerto: url.port || '5432',
      usuario,
      pooler: /\.pooler\.supabase\.com$/i.test(url.hostname),
      usuarioCorregido
    }
  };
}

class AlmacenPostgres {
  constructor(url, env) {
    this.tipo = 'postgres';
    const normalizada = normalizarDatabaseUrl(url, env || process.env);
    this.descripcion = normalizada.descripcion;
    const { Pool } = require('pg');
    this.pool = new Pool({
      connectionString: normalizada.url,
      ssl: /localhost|127\.0\.0\.1/.test(normalizada.url) ? false : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000
    });
    this.pool.on('error', (e) => console.error('PostgreSQL pool:', e.message));
  }
  async init() {
    try {
      await this.pool.query(`
      CREATE TABLE IF NOT EXISTS vigia_estados (
        usuario_id TEXT PRIMARY KEY,
        email TEXT NOT NULL DEFAULT '',
        estado JSONB NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS vigia_acciones (
        id BIGSERIAL PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        accion JSONB NOT NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS nexgile_records (
        collection TEXT NOT NULL,
        id TEXT NOT NULL,
        value JSONB NOT NULL,
        origen TEXT NOT NULL DEFAULT 'privada',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (collection, id)
      );
      CREATE INDEX IF NOT EXISTS nexgile_records_collection_idx ON nexgile_records (collection);
      `);
    } catch (e) {
      const d = this.descripcion || {};
      const donde = 'host ' + (d.host || '-') + ', puerto ' + (d.puerto || '-') + ', usuario ' + (d.usuario || '-');
      let mensaje;
      if (e && e.code === '28P01') {
        mensaje = 'PostgreSQL rechazo la clave (' + donde + '). En Render, DATABASE_URL debe ser la URI Session pooler de Supabase, usuario postgres.<referencia>, puerto 5432, con la clave de la base de datos (no la de entrar a Supabase ni la anon key).';
      } else {
        mensaje = 'No se pudo conectar a PostgreSQL (' + donde + '): ' + (e && e.message ? e.message : e);
      }
      const error = new Error(mensaje);
      if (e && e.code) error.code = e.code;
      throw error;
    }
  }
  filaEstado(f) {
    return f ? { usuarioId: f.usuario_id, email: f.email, estado: f.estado, version: f.version, actualizadoEn: f.actualizado_en } : null;
  }
  async getEstado(usuarioId) {
    const r = await this.pool.query('SELECT * FROM vigia_estados WHERE usuario_id = $1', [usuarioId]);
    return this.filaEstado(r.rows[0]);
  }
  async putEstado(usuario, estado, versionEsperada) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const r = await cliente.query('SELECT version FROM vigia_estados WHERE usuario_id = $1 FOR UPDATE', [usuario.id]);
      const actual = r.rows[0];
      if (actual && versionEsperada !== actual.version) {
        throw new ErrorHttp(409, 'La obra se actualizo en otro dispositivo. Recarga para ver la version mas reciente antes de guardar.');
      }
      const version = (actual ? actual.version : 0) + 1;
      await cliente.query(
        `INSERT INTO vigia_estados (usuario_id, email, estado, version, actualizado_en)
         VALUES ($1, $2, $3::jsonb, $4, now())
         ON CONFLICT (usuario_id) DO UPDATE
           SET email = EXCLUDED.email, estado = EXCLUDED.estado,
               version = EXCLUDED.version, actualizado_en = now()`,
        [usuario.id, usuario.email || '', JSON.stringify(estado), version]
      );
      await cliente.query('COMMIT');
      return { version };
    } catch (e) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { cliente.release(); }
  }
  async tocarEstado(usuarioId, mutador) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const r = await cliente.query('SELECT * FROM vigia_estados WHERE usuario_id = $1 FOR UPDATE', [usuarioId]);
      const actual = this.filaEstado(r.rows[0]);
      if (!actual) { await cliente.query('ROLLBACK'); return null; }
      const estado = JSON.parse(JSON.stringify(actual.estado));
      if (mutador(estado) === false) { await cliente.query('ROLLBACK'); return null; }
      const version = actual.version + 1;
      await cliente.query(
        'UPDATE vigia_estados SET estado = $2::jsonb, version = $3, actualizado_en = now() WHERE usuario_id = $1',
        [usuarioId, JSON.stringify(estado), version]
      );
      await cliente.query('COMMIT');
      return { version };
    } catch (e) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { cliente.release(); }
  }
  async addAccion(usuario, accion) {
    await this.pool.query(
      'INSERT INTO vigia_acciones (usuario_id, email, accion) VALUES ($1, $2, $3::jsonb)',
      [usuario.id, usuario.email || '', JSON.stringify(accion)]
    );
  }
  filaRecord(f) {
    return f ? { id: f.id, collection: f.collection, value: f.value, origen: f.origen, created_at: f.created_at, updated_at: f.updated_at } : null;
  }
  async listRecords(coleccion, limite) {
    const r = await this.pool.query(
      'SELECT * FROM nexgile_records WHERE collection = $1 ORDER BY updated_at DESC LIMIT $2',
      [coleccion, limite || 1000]
    );
    return r.rows.map((f) => this.filaRecord(f));
  }
  async getRecord(coleccion, id) {
    const r = await this.pool.query('SELECT * FROM nexgile_records WHERE collection = $1 AND id = $2', [coleccion, id]);
    return this.filaRecord(r.rows[0]);
  }
  async upsertRecord(coleccion, id, value, origen) {
    const r = await this.pool.query(
      `INSERT INTO nexgile_records (collection, id, value, origen)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (collection, id) DO UPDATE
         SET value = EXCLUDED.value,
             updated_at = CASE
               WHEN nexgile_records.value IS DISTINCT FROM EXCLUDED.value THEN now()
               ELSE nexgile_records.updated_at END
       RETURNING *`,
      [coleccion, id, JSON.stringify(value), origen || '']
    );
    return this.filaRecord(r.rows[0]);
  }
  async listEstados() {
    const r = await this.pool.query('SELECT * FROM vigia_estados ORDER BY actualizado_en DESC');
    return r.rows.map((f) => this.filaEstado(f));
  }
  async listAcciones(limite) {
    const r = await this.pool.query(
      'SELECT usuario_id, email, accion, creado_en FROM vigia_acciones ORDER BY id DESC LIMIT $1',
      [limite || 5000]
    );
    return r.rows.map((f) => ({
      usuarioId: f.usuario_id, email: f.email, accion: f.accion, creadoEn: f.creado_en
    }));
  }
  async listColecciones() {
    const r = await this.pool.query('SELECT DISTINCT collection FROM nexgile_records ORDER BY collection');
    return r.rows.map((f) => f.collection);
  }
  async deleteRecord(coleccion, id) {
    const r = await this.pool.query(
      'DELETE FROM nexgile_records WHERE collection = $1 AND id = $2 RETURNING *', [coleccion, id]
    );
    return this.filaRecord(r.rows[0]);
  }
}

/* ------------------- traduccion publica -> privada ------------------- */
function proyectoDesdeObra(usuario, obra, entradas, clienteId) {
  const coords = parseCoords(obra);
  const fotos = Array.isArray(obra.fotos) ? obra.fotos : [];
  const evidencias = Array.isArray(obra.evidencias) ? obra.evidencias : [];
  const criticas = entradas.filter((e) => e && e.obra === obra.id && /cr[ií]tica/i.test(String(e.estado || ''))).length;
  const proyecto = {
    id: idCorto('P', usuario.id + ':' + obra.id),
    name: texto(obra.name, 160) || 'Obra sin nombre',
    client: texto(usuario.nombre || usuario.email, 160),
    clientId: clienteId,
    budget: parseMonto(obra.monto),
    spent: 0,
    progress: Math.max(0, Math.min(100, numero(obra.avance, 0))),
    phase: texto(obra.sub, 120) || 'Obra',
    region: texto(obra.zone, 120),
    status: ESTADO_A_STATUS[obra.estado] || 'on-track',
    manager: texto(obra.resp, 160),
    team: 1,
    start: '',
    deadline: '',
    location: texto(obra.zone, 160),
    published: !obra.archivada,
    photoNote: fotos.length ? texto(fotos[0].name, 160) : '',
    carbon: 0,
    risks: criticas,
    docs: evidencias.length + fotos.length,
    vigia: {
      usuarioId: usuario.id,
      email: usuario.email || '',
      obraId: String(obra.id),
      code: texto(obra.code, 40),
      coords: texto(obra.coords, 80),
      fotos: fotos.map((f) => ({ id: String(f.id || ''), name: texto(f.name, 160), fecha: texto(f.fecha, 40), gps: f.gps || null }))
    }
  };
  if (coords) { proyecto.lat = coords.lat; proyecto.lng = coords.lng; }
  return proyecto;
}

async function sincronizarPublicaAPrivada(almacen, usuario, estado) {
  const obras = Array.isArray(estado.obras) ? estado.obras : [];
  const entradas = Array.isArray(estado.entradas) ? estado.entradas : [];
  const hoy = hoyISO();
  const acceso = await accesoCliente(almacen, usuario, true);
  const clienteId = acceso.clienteId;
  const previoCliente = acceso.cliente;
  const cliente = Object.assign({}, previoCliente || {}, {
    id: clienteId,
    name: texto(usuario.nombre || usuario.email, 160),
    email: texto(usuario.email, 200),
    plan: acceso.enPrueba || !previoCliente ? 'Prueba gratuita' : (previoCliente.plan || 'Básico'),
    start: (previoCliente && previoCliente.start) || (acceso.prueba && acceso.prueba.inicio) || hoy,
    expiry: acceso.vencimiento || sumarUnMes(hoy),
    status: acceso.suspendido ? acceso.estado : 'Activo',
    vigia: { usuarioId: usuario.id, obras: obras.length, ultimaSync: ahora() }
  });
  if (acceso.prueba && esPlanGratis(previoCliente)) {
    cliente.prueba = {
      inicio: acceso.prueba.inicio, hasta: acceso.prueba.pruebaHasta, mesesGratis: 1
    };
  }
  await almacen.upsertRecord('nexgile_clients', clienteId, cliente, 'publica');

  const vigentes = { nexgile_projects: new Set(), nexgile_documents: new Set(), nexgile_tasks: new Set(), nexgile_gps: new Set() };
  const proyectoPorObra = {};

  for (const obra of obras) {
    if (!esObjeto(obra) || !obra.id) continue;
    const proyecto = proyectoDesdeObra(usuario, obra, entradas, clienteId);
    proyectoPorObra[obra.id] = proyecto;
    vigentes.nexgile_projects.add(proyecto.id);
    const previo = await almacen.getRecord('nexgile_projects', proyecto.id);
    if (previo && esObjeto(previo.value)) {
      // Lo que el administrador ajusto en la privada no se pisa con cada sync:
      // gastado, fecha limite, equipo y fase editada se conservan.
      proyecto.spent = numero(previo.value.spent, 0);
      proyecto.deadline = texto(previo.value.deadline, 20);
      proyecto.start = texto(previo.value.start, 20);
      proyecto.team = numero(previo.value.team, 1) || 1;
      if (previo.value.phase && previo.value.phase !== 'Obra' && !obra.sub) proyecto.phase = previo.value.phase;
    }
    await almacen.upsertRecord('nexgile_projects', proyecto.id, proyecto, 'publica');

    const coords = parseCoords(obra);
    if (coords) {
      const gpsId = idCorto('GPS', usuario.id + ':' + obra.id);
      vigentes.nexgile_gps.add(gpsId);
      await almacen.upsertRecord('nexgile_gps', gpsId, {
        id: gpsId, project: proyecto.id, projectName: proyecto.name,
        lat: coords.lat, lng: coords.lng, accuracy: null,
        address: texto(obra.zone, 200), by: texto(usuario.email || usuario.nombre, 200),
        time: ahoraCorta(), source: 'VIGIA publica',
        vigia: { usuarioId: usuario.id, obraId: String(obra.id) }
      }, 'publica');
    }

    const documentos = [];
    (Array.isArray(obra.evidencias) ? obra.evidencias : []).forEach((x) => {
      if (!esObjeto(x)) return;
      if (String(x.id || '').startsWith('adm-')) return; // ya existe como documento de la privada
      documentos.push({
        semilla: 'evidencia:' + (x.id || x.texto || ''), itemId: texto(x.id, 80),
        name: texto(x.texto, 200) || 'Evidencia',
        type: 'Evidencia', status: texto(x.estado, 60) || 'Pendiente',
        date: texto(x.fecha, 20).slice(0, 10) || hoy, notes: texto(x.texto, 1000)
      });
    });
    (Array.isArray(obra.notas) ? obra.notas : []).forEach((x) => {
      if (!esObjeto(x)) return;
      documentos.push({
        semilla: 'nota:' + (x.id || x.texto || ''), itemId: texto(x.id, 80),
        name: texto(x.texto, 200) || 'Nota', type: 'Nota', status: 'Pendiente',
        date: texto(x.fecha, 20).slice(0, 10) || hoy, notes: texto(x.texto, 1000)
      });
    });
    (Array.isArray(obra.incidencias) ? obra.incidencias : []).forEach((x) => {
      if (!esObjeto(x)) return;
      if (String(x.id || '').startsWith('adm-')) return; // ya existe como documento de la privada
      const cerrada = /cerrad/i.test(String(x.estado || ''));
      const severidad = texto(x.severidad, 40) || 'Media';
      const foto = esObjeto(x.foto) ? x.foto : {};
      const src = typeof foto.datos === 'string' && foto.datos.startsWith('data:image/') && foto.datos.length < 3000000 ? foto.datos : '';
      const formato = src ? texto(src.slice(11, src.indexOf(';')), 20).toUpperCase().replace('JPEG', 'JPG') : '';
      const detalle = [
        x.descripcion || x.texto || '',
        x.ubicacion ? 'Ubicación: ' + x.ubicacion : '',
        x.elementoNombre ? 'Elemento: ' + x.elementoNombre : '',
        x.responsable ? 'Responsable: ' + x.responsable : '',
        x.plazo ? 'Plazo: ' + x.plazo : '',
        x.personas ? 'Personas afectadas: ' + x.personas : '',
        x.lesiones ? 'Hubo lesiones' : '',
        cerrada && x.cierre ? 'Cierre: ' + [x.cierre.fecha, x.cierre.nota, x.cierre.firmadoPor].filter(Boolean).join(' · ') : ''
      ].filter(Boolean).join('\n');
      documentos.push({
        semilla: 'incidencia:' + (x.id || x.descripcion || ''), itemId: texto(x.id, 80),
        name: texto((x.tipo ? x.tipo + ': ' : '') + (x.descripcion || x.texto || 'Incidencia'), 200),
        type: 'Incidencia', status: cerrada ? 'Cerrada' : severidad,
        date: texto(x.fecha, 20).slice(0, 10) || hoy, notes: texto(detalle, 1500),
        size: src ? Math.max(1, Math.round(src.length * 0.75 / 1024)) + ' KB' : '—',
        formato, src, severidad, tipoIncidencia: texto(x.tipo, 80),
        ubicacion: texto(x.ubicacion, 200), responsable: texto(x.responsable, 160),
        plazo: texto(x.plazo, 20), personas: numero(x.personas, 0),
        lesiones: !!x.lesiones, estadoIncidencia: cerrada ? 'Cerrada' : 'Abierta',
        cierre: esObjeto(x.cierre) ? x.cierre : null
      });
    });
    (Array.isArray(obra.fotos) ? obra.fotos : []).forEach((f) => {
      if (!esObjeto(f)) return;
      // La foto llega con su imagen para poder verla y descargarla en el admin.
      const src = typeof f.src === 'string' && f.src.startsWith('data:image/') && f.src.length < 3000000 ? f.src : '';
      const formato = src ? texto(src.slice(11, src.indexOf(';')), 20).toUpperCase().replace('JPEG', 'JPG') : texto(String(f.name || '').split('.').pop(), 10).toUpperCase();
      documentos.push({
        semilla: 'foto:' + (f.id || f.name || ''), itemId: texto(f.id, 80),
        name: texto(f.name, 200) || 'Foto de obra', type: 'Foto', status: 'Recibida',
        date: texto(f.fecha, 20).slice(0, 10) || hoy,
        size: src ? Math.max(1, Math.round(src.length * 0.75 / 1024)) + ' KB' : '—',
        formato: formato || 'JPG', src,
        notes: 'Foto subida desde el area publica' + (formato ? ' · Formato ' + formato : '') + '.'
      });
    });
    // Control de cada obra: equipos, herramientas y almacen tambien llegan
    // al admin como documentos de control de la obra.
    const controles = [
      ['equipos', 'Equipo', (x) => [x.nombre, x.rol, x.turno].filter(Boolean).join(' · ')],
      ['herramientas', 'Herramienta', (x) => [x.nombre, x.cant ? 'x' + x.cant : '', x.estado].filter(Boolean).join(' · ')],
      ['almacen', 'Almacén', (x) => [x.material, x.cant != null ? x.cant + ' ' + (x.unidad || '') : ''].filter(Boolean).join(' · ')]
    ];
    controles.forEach(([clave, tipo, describir]) => {
      (Array.isArray(obra[clave]) ? obra[clave] : []).forEach((x) => {
        if (!esObjeto(x)) return;
        const detalle = describir(x);
        if (!detalle) return;
        documentos.push({
          semilla: clave + ':' + (x.id || detalle), itemId: texto(x.id, 80),
          name: texto(detalle, 200), type: tipo,
          status: texto(x.estado || x.severidad, 60) || 'Recibido',
          date: texto(x.fecha, 20).slice(0, 10) || hoy, notes: texto(detalle, 1000)
        });
      });
    });
    for (const doc of documentos) {
      const docId = idCorto('D', usuario.id + ':' + obra.id + ':' + doc.semilla);
      vigentes.nexgile_documents.add(docId);
      const previoDoc = await almacen.getRecord('nexgile_documents', docId);
      await almacen.upsertRecord('nexgile_documents', docId, {
        id: docId, name: doc.name, project: proyecto.id, type: doc.type,
        size: doc.size || '—', formato: doc.formato || '', src: doc.src || '',
        by: texto(usuario.email || usuario.nombre, 200),
        status: (previoDoc && previoDoc.value && ['Nota','Foto','Equipo','Herramienta','Almacén'].includes(doc.type) && previoDoc.value.status) ? previoDoc.value.status : doc.status,
        date: doc.date, notes: doc.notes, isPublic: true,
        reviewer: (previoDoc && previoDoc.value && previoDoc.value.reviewer) || '',
        severidad: doc.severidad || '', tipoIncidencia: doc.tipoIncidencia || '',
        ubicacion: doc.ubicacion || '', responsable: doc.responsable || '',
        plazo: doc.plazo || '', personas: doc.personas || 0,
        lesiones: !!doc.lesiones, estadoIncidencia: doc.estadoIncidencia || '',
        cierre: doc.cierre || null,
        vigia: { usuarioId: usuario.id, obraId: String(obra.id), itemId: doc.itemId || '' }
      }, 'publica');
    }
  }

  for (const entrada of entradas) {
    if (!esObjeto(entrada) || !entrada.id) continue;
    if (String(entrada.id).startsWith('adm-')) continue; // ya existe como tarea de la privada
    const proyecto = proyectoPorObra[entrada.obra];
    const tareaId = idCorto('T', usuario.id + ':entrada:' + entrada.id);
    vigentes.nexgile_tasks.add(tareaId);
    await almacen.upsertRecord('nexgile_tasks', tareaId, {
      id: tareaId,
      project: proyecto ? proyecto.id : '',
      title: texto((entrada.tipo ? entrada.tipo + ': ' : '') + (entrada.act || ''), 300) || 'Entrada de bitacora',
      start: texto(entrada.fecha, 20).slice(0, 10) || hoy,
      deadline: texto(entrada.fecha, 20).slice(0, 10) || hoy,
      progress: /aprobado/i.test(String(entrada.estado || '')) ? 100 : 0,
      assignee: texto(entrada.resp, 160),
      durationDays: 1,
      status: texto(entrada.estado, 60) || 'Pendiente',
      vigia: { usuarioId: usuario.id, obraId: String(entrada.obra || ''), entradaId: String(entrada.id) }
    }, 'publica');
  }

  // Limpieza: lo que el cliente borro en la publica desaparece de la privada,
  // pero solo registros que nacieron de este mismo cliente.
  for (const coleccion of Object.keys(vigentes)) {
    const existentes = await almacen.listRecords(coleccion, 5000);
    for (const registro of existentes) {
      const v = registro.value && registro.value.vigia;
      const dueno = v && v.usuarioId === usuario.id;
      if (dueno && !vigentes[coleccion].has(registro.id)) {
        await almacen.deleteRecord(coleccion, registro.id);
      }
    }
  }
  return { clienteId, proyectos: vigentes.nexgile_projects.size };
}

/* ------------------- traduccion privada -> publica ------------------- */
async function sincronizarPrivadaAPublica(almacen, coleccion, accion, registroPrevio, valor) {
  if (coleccion === 'nexgile_projects') {
    const referencia = (valor && valor.vigia) || (registroPrevio && registroPrevio.value && registroPrevio.value.vigia);
    if (!referencia || !referencia.usuarioId || !referencia.obraId) return;
    await almacen.tocarEstado(referencia.usuarioId, (estado) => {
      const obra = (estado.obras || []).find((o) => String(o.id) === String(referencia.obraId));
      if (!obra) return false;
      if (accion === 'delete') { obra.archivada = true; return true; }
      if (valor.name) obra.name = texto(valor.name, 160);
      if (valor.progress != null) obra.avance = Math.max(0, Math.min(100, numero(valor.progress, obra.avance || 0)));
      if (valor.budget != null && numero(valor.budget, 0) > 0) obra.monto = String(numero(valor.budget, 0));
      if (valor.manager != null) obra.resp = texto(valor.manager, 160);
      if (valor.region) obra.zone = texto(valor.region, 160);
      if (valor.status && STATUS_A_ESTADO[valor.status]) obra.estado = STATUS_A_ESTADO[valor.status];
      if (valor.published != null) obra.archivada = valor.published === false;
      if (typeof valor.lat === 'number' && typeof valor.lng === 'number') {
        obra.coords = valor.lat.toFixed(6) + ', ' + valor.lng.toFixed(6);
      }
      return true;
    });
    return;
  }
  const valorFinal = esObjeto(valor) ? valor : (registroPrevio && registroPrevio.value);
  if (!esObjeto(valorFinal) || !valorFinal.project) return;
  const proyecto = await almacen.getRecord('nexgile_projects', String(valorFinal.project));
  const referencia = (valorFinal.vigia && valorFinal.vigia.usuarioId ? valorFinal.vigia : null) ||
    (proyecto && proyecto.value && proyecto.value.vigia);
  if (!referencia || !referencia.usuarioId || !referencia.obraId) return;
  const idAdm = 'adm-' + String(valorFinal.id || hash(JSON.stringify(valorFinal)).slice(0, 10));
  if (coleccion === 'nexgile_documents') {
    await almacen.tocarEstado(referencia.usuarioId, (estado) => {
      const obra = (estado.obras || []).find((o) => String(o.id) === String(referencia.obraId));
      if (!obra) return false;
      const itemId = valorFinal.vigia && valorFinal.vigia.itemId ? String(valorFinal.vigia.itemId) : '';
      const listas = ['evidencias', 'notas', 'incidencias', 'fotos'];
      let listaNombre = null, indice = -1;
      for (const nombre of listas) {
        if (!Array.isArray(obra[nombre])) continue;
        indice = obra[nombre].findIndex((x) => x && (String(x.id) === idAdm || (itemId && String(x.id) === itemId)));
        if (indice >= 0) { listaNombre = nombre; break; }
      }
      if (accion === 'delete') {
        if (!listaNombre) return false;
        obra[listaNombre].splice(indice, 1);
        return true;
      }
      const textoDoc = texto([valorFinal.name, valorFinal.notes].filter(Boolean).join(' — '), 1000);
      if (listaNombre) {
        const item = obra[listaNombre][indice];
        if (listaNombre === 'fotos') {
          if (valorFinal.name) item.name = texto(valorFinal.name, 200);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
          if (typeof valorFinal.src === 'string' && valorFinal.src.startsWith('data:image/')) item.src = valorFinal.src;
        } else if (listaNombre === 'incidencias') {
          if (/aprob|cerrad/i.test(String(valorFinal.status || ''))) {
            item.estado = 'Cerrada';
            item.cierre = item.cierre || { fecha: ahora().slice(0, 10), nota: 'Cerrada desde VIGIA ADMIN', firmadoPor: 'Administrador' };
          } else {
            item.estado = 'Abierta';
            if (/alta|media|baja/i.test(String(valorFinal.status || ''))) item.severidad = texto(valorFinal.status, 40);
          }
        } else {
          if (textoDoc) item.texto = textoDoc;
          item.estado = texto(valorFinal.status, 60) || item.estado || 'Pendiente';
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        }
        return true;
      }
      if (itemId) return false; // nacio en la publica y ya no existe alli
      if (!Array.isArray(obra.evidencias)) obra.evidencias = [];
      obra.evidencias.push({
        id: idAdm, texto: textoDoc,
        estado: texto(valorFinal.status, 60) || 'Pendiente',
        fecha: texto(valorFinal.date, 20).slice(0, 10) || ahora().slice(0, 10)
      });
      return true;
    });
  }
  if (coleccion === 'nexgile_tasks') {
    await almacen.tocarEstado(referencia.usuarioId, (estado) => {
      if (!Array.isArray(estado.entradas)) estado.entradas = [];
      const entradaId = valorFinal.vigia && valorFinal.vigia.entradaId ? String(valorFinal.vigia.entradaId) : '';
      const indice = estado.entradas.findIndex((x) => x && (String(x.id) === idAdm || (entradaId && String(x.id) === entradaId)));
      if (accion === 'delete') {
        if (indice < 0) return false;
        estado.entradas.splice(indice, 1);
        return true;
      }
      const datosEntrada = {
        fecha: texto(valorFinal.start || valorFinal.deadline, 20).slice(0, 10) || ahora().slice(0, 10),
        tipo: 'ACTA', act: texto(valorFinal.title, 500),
        resp: texto(valorFinal.assignee, 160), obra: String(referencia.obraId),
        estado: texto(valorFinal.status, 60) || (numero(valorFinal.progress, 0) >= 100 ? 'Aprobado' : 'Pendiente')
      };
      if (indice >= 0) { Object.assign(estado.entradas[indice], datosEntrada); return true; }
      if (entradaId) return false;
      estado.entradas.push(Object.assign({ id: idAdm }, datosEntrada));
      return true;
    });
  }
}
/* ------------------------------ seguridad ------------------------------ */
function pedirJson(url, headers, opciones) {
  const opts = opciones || {};
  const cuerpo = opts.bodyCrudo != null ? String(opts.bodyCrudo)
    : (opts.body == null ? null : JSON.stringify(opts.body));
  const cabeceras = Object.assign({}, headers || {});
  if (cuerpo) {
    cabeceras['Content-Type'] = opts.contentType || 'application/json';
    cabeceras['Content-Length'] = Buffer.byteLength(cuerpo);
  }
  const transporte = String(url).startsWith('http://') ? http : https;
  return new Promise((resolve, reject) => {
    const req = transporte.request(url, {
      method: opts.method || 'GET', headers: cabeceras, timeout: 8000
    }, (res) => {
      let cuerpo = '';
      res.on('data', (c) => { cuerpo += c; if (cuerpo.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => {
        let datos = null;
        try { datos = JSON.parse(cuerpo); } catch (e) { /* respuesta no JSON */ }
        resolve({ status: res.statusCode, datos });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (cuerpo) req.write(cuerpo);
    req.end();
  });
}

function crearValidadorSupabase(env) {
  const cache = new Map();
  return async function validar(token) {
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const anon = String(env.SUPABASE_ANON_KEY || '');
    if (!url || !anon) throw new ErrorHttp(503, 'El servidor no tiene configurado Supabase (SUPABASE_URL y SUPABASE_ANON_KEY).');
    if (!token) throw new ErrorHttp(401, 'Falta la sesion. Inicia sesion de nuevo.');
    const clave = hash(token);
    const enCache = cache.get(clave);
    if (enCache && enCache.expira > Date.now()) return enCache.usuario;
    let respuesta;
    try {
      respuesta = await pedirJson(url + '/auth/v1/user', {
        apikey: anon, Authorization: 'Bearer ' + token
      });
    } catch (e) {
      throw new ErrorHttp(502, 'No se pudo verificar la sesion con Supabase.');
    }
    if (respuesta.status !== 200 || !respuesta.datos || !respuesta.datos.id) {
      throw new ErrorHttp(401, 'La sesion no es valida o vencio. Inicia sesion de nuevo.');
    }
    const meta = respuesta.datos.user_metadata || {};
    const usuario = {
      id: String(respuesta.datos.id),
      email: String(respuesta.datos.email || ''),
      nombre: String(meta.full_name || meta.name || respuesta.datos.email || '')
    };
    cache.set(clave, { usuario, expira: Date.now() + 60000 });
    if (cache.size > 1000) cache.clear();
    return usuario;
  };
}

function comparacionSegura(a, b) {
  const textoA = String(a || '');
  const textoB = String(b || '');
  if (!textoA || !textoB) return false;
  return crypto.timingSafeEqual(
    Buffer.from(hash(textoA), 'hex'),
    Buffer.from(hash(textoB), 'hex')
  );
}

function claveAdminValida(env, recibida) {
  return comparacionSegura(recibida, String(env.ADMIN_API_KEY || ''));
}

function usuarioAdminEsperado(env) {
  return String(env.ADMIN_USER || 'admin').trim() || 'admin';
}

function claveAdminEsperada(env) {
  // ADMIN_PASSWORD es la contrasena que se escribe en VIGIA ADMIN.
  // ADMIN_API_KEY queda como compatibilidad para instalaciones anteriores.
  return String(env.ADMIN_PASSWORD || env.ADMIN_API_KEY || '');
}

function secretoSesionAdmin(env) {
  return String(env.ADMIN_SESSION_SECRET || env.ADMIN_API_KEY || env.ADMIN_PASSWORD || '');
}

function correosAdmin(env) {
  return String(env.ADMIN_EMAILS || '')
    .split(',')
    .map((correo) => correo.trim().toLowerCase())
    .filter(Boolean);
}

function adminConfigurado(env) {
  const porClave = !!claveAdminEsperada(env);
  const porSupabase = !!(
    env.SUPABASE_URL && env.SUPABASE_ANON_KEY &&
    correosAdmin(env).length && secretoSesionAdmin(env)
  );
  return porClave || porSupabase;
}

function base64url(textoValor) {
  return Buffer.from(String(textoValor), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function firmarSesionAdmin(env, usuario, mantener) {
  const secreto = secretoSesionAdmin(env);
  if (!secreto) throw new ErrorHttp(503, 'El servidor no tiene configurado el secreto de sesion del administrador.');
  const ahoraSeg = Math.floor(Date.now() / 1000);
  const duracion = mantener ? 30 * 24 * 60 * 60 : 12 * 60 * 60;
  const carga = {
    tipo: 'admin',
    usuario: texto(usuario, 160),
    jti: crypto.randomBytes(16).toString('hex'),
    iat: ahoraSeg,
    exp: ahoraSeg + duracion
  };
  const cuerpo = base64url(JSON.stringify(carga));
  const firma = crypto.createHmac('sha256', secreto).update(cuerpo).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return {
    token: cuerpo + '.' + firma,
    expiraEn: new Date(carga.exp * 1000).toISOString()
  };
}

function verificarSesionAdmin(env, token) {
  const secreto = secretoSesionAdmin(env);
  const partes = String(token || '').split('.');
  if (!secreto || partes.length !== 2) return null;
  const firmaEsperada = crypto.createHmac('sha256', secreto).update(partes[0]).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  if (!comparacionSegura(partes[1], firmaEsperada)) return null;
  try {
    const carga = JSON.parse(Buffer.from(
      partes[0].replace(/-/g, '+').replace(/_/g, '/'), 'base64'
    ).toString('utf8'));
    if (!carga || carga.tipo !== 'admin' || !carga.usuario) return null;
    if (!Number.isFinite(carga.exp) || carga.exp <= Math.floor(Date.now() / 1000)) return null;
    return { usuario: String(carga.usuario), expiraEn: new Date(carga.exp * 1000).toISOString() };
  } catch (e) {
    return null;
  }
}

async function loginAdminSupabase(env, usuario, contrasena) {
  const correo = String(usuario || '').trim().toLowerCase();
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = String(env.SUPABASE_ANON_KEY || '');
  if (!correo.includes('@') || !url || !anon || !correosAdmin(env).includes(correo)) return false;
  let respuesta;
  try {
    respuesta = await pedirJson(url + '/auth/v1/token?grant_type=password', {
      apikey: anon
    }, { method: 'POST', body: { email: correo, password: String(contrasena || '') } });
  } catch (e) {
    throw new ErrorHttp(502, 'No se pudo verificar el acceso con Supabase.');
  }
  const correoRespuesta = String(
    respuesta.datos && respuesta.datos.user && respuesta.datos.user.email || ''
  ).toLowerCase();
  return respuesta.status === 200 && !!respuesta.datos &&
    !!respuesta.datos.access_token && correoRespuesta === correo;
}

async function recuperarAdminSupabase(env, usuario) {
  const correo = String(usuario || '').trim().toLowerCase();
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = String(env.SUPABASE_ANON_KEY || '');
  if (!correo.includes('@') || !url || !anon || !correosAdmin(env).includes(correo)) return false;
  try {
    await pedirJson(url + '/auth/v1/recover', { apikey: anon }, {
      method: 'POST', body: { email: correo }
    });
  } catch (e) { /* la respuesta al usuario es generica */ }
  return true;
}

/* -------------------------------- servidor -------------------------------- */
function leerCuerpo(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > LIMITE_CUERPO) { reject(new ErrorHttp(413, 'El envio es demasiado grande.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes).toString('utf8')));
    req.on('error', reject);
  });
}

async function leerJson(req) {
  const crudo = await leerCuerpo(req);
  if (!crudo.trim()) return {};
  try { return JSON.parse(crudo); }
  catch (e) { throw new ErrorHttp(400, 'El cuerpo no es JSON valido.'); }
}

function responder(res, status, datos, headers) {
  const esBinario = Buffer.isBuffer(datos);
  const cuerpo = esBinario || typeof datos === 'string' ? datos : JSON.stringify(datos);
  res.writeHead(status, Object.assign({
    'Content-Type': esBinario ? 'application/octet-stream' : (typeof datos === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8'),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()'
  }, headers || {}));
  res.end(cuerpo);
}

function aplicarCors(req, res, env) {
  const origen = req.headers.origin;
  if (!origen) return;
  /* Cerrado por defecto: la app servida por este mismo backend no necesita
     CORS. Solo pasan los origenes de CORS_ORIGINS y el desarrollo local. */
  const permitidos = String(env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const esLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen);
  if (permitidos.includes(origen) || esLocal) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Vigia-Version, X-Vigia-Dispositivo, X-Vigia-Usuario, X-Vigia-Nombre, X-Admin-Key, X-Admin-Session');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
  }
}

const cacheHtml = {};
function leerHtml(ruta) {
  const stat = fs.statSync(ruta);
  const enCache = cacheHtml[ruta];
  if (enCache && enCache.mtime === stat.mtimeMs) return enCache.html;
  const html = fs.readFileSync(ruta, 'utf8');
  cacheHtml[ruta] = { mtime: stat.mtimeMs, html };
  return html;
}


/* ------------------------- cobro PayPal (alquiler) ------------------------- */
const PLANES_ALQUILER = [
  { id: 'basico', nombre: 'Básico' },
  { id: 'profesional', nombre: 'Profesional' },
  { id: 'empresa', nombre: 'Empresa' }
];
function configCobroDefecto() {
  return {
    id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox',
    moneda: 'USD', correoReceptor: '',
    planes: {
      basico: { precio: 0, dias: 30 },
      profesional: { precio: 0, dias: 30 },
      empresa: { precio: 0, dias: 30 }
    }
  };
}
function normalizarConfigCobro(valor) {
  const base = configCobroDefecto();
  const v = esObjeto(valor) ? valor : {};
  const planes = esObjeto(v.planes) ? v.planes : {};
  for (const plan of PLANES_ALQUILER) {
    const p = esObjeto(planes[plan.id]) ? planes[plan.id] : {};
    base.planes[plan.id] = {
      precio: Math.max(0, Math.round(numero(p.precio, 0) * 100) / 100),
      dias: Math.max(1, Math.min(3650, Math.round(numero(p.dias, 30)) || 30))
    };
  }
  base.activo = v.activo !== false;
  base.modo = String(v.modo || '').toLowerCase() === 'live' ? 'live' : 'sandbox';
  base.moneda = ['USD', 'EUR'].includes(String(v.moneda || '').toUpperCase())
    ? String(v.moneda).toUpperCase() : 'USD';
  base.correoReceptor = texto(v.correoReceptor, 200).trim();
  return base;
}
async function leerConfigCobro(almacen) {
  const registro = await almacen.getRecord('nexgile_payment_method', 'main')
    .catch(() => null);
  return normalizarConfigCobro(registro ? registro.value : null);
}
function paypalModo(env, config) {
  const deEnv = String(env.PAYPAL_MODE || '').toLowerCase();
  if (deEnv === 'live' || deEnv === 'sandbox') return deEnv;
  return config && config.modo === 'live' ? 'live' : 'sandbox';
}
function paypalConfigurado(env) {
  return !!(String(env.PAYPAL_CLIENT_ID || '').trim() &&
    String(env.PAYPAL_CLIENT_SECRET || '').trim());
}
function paypalBase(env, modo) {
  const propia = String(env.PAYPAL_API_BASE || '').trim().replace(/\/+$/, '');
  if (propia) return propia;
  return modo === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}
const cacheTokenPaypal = new Map();
async function paypalToken(env, modo) {
  const llave = modo + '|' + String(env.PAYPAL_CLIENT_ID || '');
  const enCache = cacheTokenPaypal.get(llave);
  if (enCache && enCache.expira > Date.now()) return enCache.token;
  const credenciales = Buffer.from(
    String(env.PAYPAL_CLIENT_ID || '') + ':' + String(env.PAYPAL_CLIENT_SECRET || '')
  ).toString('base64');
  const respuesta = await pedirJson(paypalBase(env, modo) + '/v1/oauth2/token', {
    Authorization: 'Basic ' + credenciales, Accept: 'application/json'
  }, {
    method: 'POST', bodyCrudo: 'grant_type=client_credentials',
    contentType: 'application/x-www-form-urlencoded'
  }).catch(() => null);
  if (!respuesta || respuesta.status !== 200 || !respuesta.datos || !respuesta.datos.access_token) {
    throw new ErrorHttp(502, 'PayPal no acepto las credenciales. Revisa PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET y el modo (sandbox/live).');
  }
  const token = String(respuesta.datos.access_token);
  cacheTokenPaypal.set(llave, {
    token, expira: Date.now() + Math.max(60, numero(respuesta.datos.expires_in, 3600) - 60) * 1000
  });
  return token;
}
async function paypalPedir(env, modo, ruta, metodo, cuerpo, cabecerasExtra) {
  const token = await paypalToken(env, modo);
  const respuesta = await pedirJson(paypalBase(env, modo) + ruta, Object.assign({
    Authorization: 'Bearer ' + token, Accept: 'application/json'
  }, cabecerasExtra || {}), { method: metodo || 'GET', body: cuerpo == null ? null : cuerpo })
    .catch(() => null);
  if (!respuesta) throw new ErrorHttp(502, 'No se pudo conectar con PayPal.');
  return respuesta;
}
function configCobroPublica(env, config) {
  const modo = paypalModo(env, config);
  return {
    ok: true, proveedor: 'PayPal', activo: config.activo, modo,
    moneda: config.moneda,
    paypalConfigurado: paypalConfigurado(env),
    clientId: paypalConfigurado(env) ? String(env.PAYPAL_CLIENT_ID).trim() : '',
    planes: PLANES_ALQUILER.map((plan) => ({
      id: plan.id, nombre: plan.nombre,
      precio: config.planes[plan.id].precio,
      dias: config.planes[plan.id].dias
    }))
  };
}

/* ------------------------------ respaldo ------------------------------ */
async function datosRespaldo(almacen) {
  const colecciones = (await almacen.listColecciones())
    .filter((c) => c !== 'nexgile_respaldos');
  const records = {};
  let total = 0;
  for (const coleccion of colecciones) {
    records[coleccion] = await almacen.listRecords(coleccion, 100000);
    total += records[coleccion].length;
  }
  const estados = await almacen.listEstados();
  const acciones = await almacen.listAcciones(5000);
  return {
    datos: {
      formato: 'vigia-respaldo-1', creadoEn: ahora(),
      estados, records, acciones
    },
    resumen: {
      estados: estados.length, registros: total,
      colecciones: colecciones.length, acciones: acciones.length
    }
  };
}
async function crearRespaldo(almacen, origen) {
  const { datos, resumen } = await datosRespaldo(almacen);
  const comprimido = zlib.gzipSync(Buffer.from(JSON.stringify(datos), 'utf8')).toString('base64');
  const id = 'RESP-' + ahora().replace(/[-:T]/g, '').slice(0, 14) + '-' +
    crypto.randomUUID().slice(0, 6).toUpperCase();
  resumen.bytesComprimidos = Buffer.byteLength(comprimido);
  await almacen.upsertRecord('nexgile_respaldos', id, {
    id, creadoEn: datos.creadoEn, origen: origen || 'automatico',
    resumen, datosGzipBase64: comprimido
  }, 'privada');
  /* Se guardan solo las ultimas 3 copias para no llenar la base. */
  const previos = await almacen.listRecords('nexgile_respaldos', 50);
  for (const extra of previos.slice(3)) {
    await almacen.deleteRecord('nexgile_respaldos', extra.id).catch(() => {});
  }
  return { id, creadoEn: datos.creadoEn, resumen };
}
function programarRespaldos(almacen, env) {
  if (String(env.RESPALDO_AUTOMATICO || '').toLowerCase() === 'false') return;
  const revisar = async () => {
    try {
      const ultimos = await almacen.listRecords('nexgile_respaldos', 1);
      const ultimo = ultimos[0] && ultimos[0].value && ultimos[0].value.creadoEn;
      if (!ultimo || Date.now() - new Date(ultimo).getTime() > 24 * 3600000) {
        await crearRespaldo(almacen, 'automatico');
        console.log('Respaldo automatico creado.');
      }
    } catch (e) { console.error('respaldo automatico:', e.message); }
  };
  const primero = setTimeout(revisar, 120000);
  const cada = setInterval(revisar, 6 * 3600000);
  if (primero.unref) primero.unref();
  if (cada.unref) cada.unref();
}

function crearServidor(opciones) {
  const opts = opciones || {};
  const env = opts.env || process.env;
  const almacen = opts.almacen;
  const validarToken = opts.validarToken || crearValidadorSupabase(env);
  programarRespaldos(almacen, env);

  const golpes = new Map();
  function limitar(req, clave, maximo) {
    const ip = String(req.socket && req.socket.remoteAddress || '');
    const llave = ip + '|' + clave;
    const ahoraMs = Date.now();
    const lista = (golpes.get(llave) || []).filter((t) => ahoraMs - t < 60000);
    lista.push(ahoraMs);
    golpes.set(llave, lista);
    if (golpes.size > 5000) golpes.clear();
    if (lista.length > (maximo || 240)) throw new ErrorHttp(429, 'Demasiadas peticiones. Espera un minuto.');
  }
  function decodificar(v) {
    try { return decodeURIComponent(String(v || '')); } catch (e) { return String(v || ''); }
  }
  async function usuarioPublico(req) {
    const auth = String(req.headers.authorization || '');
    const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
    if (token) return validarToken(token);
    // Con Supabase configurado, la publica exige su sesion real. La
    // identidad por dispositivo queda solo para desarrollo local sin
    // Supabase, nunca como puerta alterna en produccion.
    if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY) return validarToken(token);
    const dispositivo = String(req.headers['x-vigia-dispositivo'] || '').trim();
    if (/^[A-Za-z0-9-]{16,80}$/.test(dispositivo)) {
      limitar(req, dispositivo);
      const nombreCrudo = decodificar(req.headers['x-vigia-nombre']).trim();
      const usuarioCrudo = decodificar(req.headers['x-vigia-usuario']).trim();
      const nombre = nombreCrudo && nombreCrudo.toLowerCase() !== 'local'
        ? nombreCrudo
        : (usuarioCrudo && usuarioCrudo.toLowerCase() !== 'local'
          ? usuarioCrudo
          : 'Cliente ' + dispositivo.replace(/-/g, '').slice(0, 6).toUpperCase());
      return { id: 'disp-' + hash(dispositivo).slice(0, 32), email: '', nombre: texto(nombre, 160), dispositivo: true };
    }
    return validarToken(token);
  }

  async function exigirAdmin(req) {
    if (!adminConfigurado(env)) {
      throw new ErrorHttp(503, 'El servidor no tiene configurado el acceso del administrador.');
    }
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const token = String(req.headers['x-admin-session'] || '').trim() || bearer;
    const sesion = verificarSesionAdmin(env, token);
    if (sesion) {
      const revocada = await almacen.getRecord('nexgile_sesiones_revocadas', hash(token));
      if (!revocada) return sesion;
      throw new ErrorHttp(401, 'La sesion fue cerrada. Inicia sesion de nuevo.');
    }
    const recibida = String(req.headers['x-admin-key'] || '').trim() || bearer;
    if (claveAdminValida(env, recibida)) return { usuario: usuarioAdminEsperado(env) };
    throw new ErrorHttp(401, 'Sesion de administrador no valida o vencida.');
  }

  async function cerrarSesionAdmin(req, res) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const token = String(req.headers['x-admin-session'] || '').trim() || bearer;
    const sesion = verificarSesionAdmin(env, token);
    if (sesion) {
      await almacen.upsertRecord('nexgile_sesiones_revocadas', hash(token), {
        usuario: sesion.usuario,
        expiraEn: sesion.expiraEn || null,
        cerradaEn: ahora()
      }, 'privada');
    }
    return responder(res, 200, { ok: true, cerrada: !!sesion });
  }

  async function iniciarSesionAdmin(req, res) {
    const cuerpo = await leerJson(req);
    const usuario = texto(cuerpo.usuario, 160).trim();
    const contrasena = String(cuerpo.contrasena || cuerpo.password || '');
    const mantener = !!cuerpo.mantener;
    if (!usuario || !contrasena) {
      throw new ErrorHttp(400, 'Escribe el usuario administrador y la contrasena.');
    }
    limitar(req, 'admin-login:' + usuario.toLowerCase(), 10);
    if (!adminConfigurado(env)) {
      throw new ErrorHttp(503, 'El servidor no tiene configurado el acceso del administrador.');
    }
    const usuarioOk = comparacionSegura(
      usuario.toLowerCase(), usuarioAdminEsperado(env).toLowerCase()
    );
    const claveOk = comparacionSegura(contrasena, claveAdminEsperada(env));
    let valido = usuarioOk && claveOk;
    if (!valido) valido = await loginAdminSupabase(env, usuario, contrasena);
    if (!valido) throw new ErrorHttp(401, 'Usuario o contrasena incorrectos.');
    const sesion = firmarSesionAdmin(env, usuario, mantener);
    return responder(res, 200, {
      ok: true, token: sesion.token, usuario, expiraEn: sesion.expiraEn
    });
  }

  async function recuperarSesionAdmin(req, res) {
    const cuerpo = await leerJson(req);
    const usuario = texto(cuerpo.usuario, 160).trim();
    if (!usuario) throw new ErrorHttp(400, 'Escribe primero tu usuario administrador.');
    limitar(req, 'admin-recuperar:' + usuario.toLowerCase(), 5);
    await recuperarAdminSupabase(env, usuario);
    return responder(res, 200, {
      ok: true,
      mensaje: 'Si el usuario es un correo autorizado de Supabase, recibiras el enlace de recuperacion. Si entras con el usuario admin de Render, cambia ADMIN_PASSWORD en Environment.'
    });
  }

  async function accionesAdmin(req, res) {
    const sesionAdmin = await exigirAdmin(req);
    const crudo = await leerJson(req);
    // El panel admin manda {action, args:{collection,id,value}} y la prueba
    // manda los campos sueltos: se aceptan las dos formas.
    const cuerpo = Object.assign({}, esObjeto(crudo.args) ? crudo.args : {}, crudo);
    const accion = String(cuerpo.action || '');
    const coleccion = String(cuerpo.collection || '');
    if (!/^nexgile_[a-z_]+$/.test(coleccion) || COLECCIONES_PROTEGIDAS.has(coleccion)) throw new ErrorHttp(400, 'Coleccion no permitida: ' + coleccion);
    if (accion === 'records.list') {
      const limite = Math.max(1, Math.min(5000, numero(cuerpo.limit, 1000)));
      const records = await almacen.listRecords(coleccion, limite);
      return responder(res, 200, { records, data: { records } });
    }
    if (accion === 'records.get') {
      const registro = await almacen.getRecord(coleccion, String(cuerpo.id || ''));
      if (!registro) throw new ErrorHttp(404, 'Registro no encontrado.');
      return responder(res, 200, Object.assign({}, registro, { data: registro }));
    }
    if (accion === 'records.create' || accion === 'records.replace' || accion === 'records.put') {
      const valor = cuerpo.value;
      if (!esObjeto(valor)) throw new ErrorHttp(400, 'value debe ser un objeto.');
      let id = String(cuerpo.id || valor.id || '');
      if (!id) id = COLECCIONES_SINGLETON.has(coleccion) ? 'main' : 'rec-' + crypto.randomUUID();
      const previo = await almacen.getRecord(coleccion, id);
      const registro = await almacen.upsertRecord(coleccion, id, valor, 'privada');
      await sincronizarPrivadaAPublica(
        almacen, coleccion, accion === 'records.create' ? 'create' : 'replace', previo, valor
      ).catch((e) => console.error('sync privada->publica:', e.message));
      if (coleccion !== 'nexgile_audit') {
        const auditId = 'AUD-' + crypto.randomUUID();
        await almacen.upsertRecord('nexgile_audit', auditId, {
          id: auditId, action: (previo ? 'Editar ' : 'Crear ') + coleccion.replace('nexgile_', ''),
          module: 'VIGIA ADMIN', detail: texto(valor.name || valor.title || valor.email || id, 200),
          by: texto(sesionAdmin.usuario || 'admin', 160), time: ahora()
        }, 'privada').catch(() => {});
      }
      return responder(res, accion === 'records.create' ? 201 : 200, Object.assign({}, registro, { data: registro }));
    }
    if (accion === 'records.delete') {
      const id = String(cuerpo.id || '');
      const previo = await almacen.deleteRecord(coleccion, id);
      if (previo) {
        await sincronizarPrivadaAPublica(almacen, coleccion, 'delete', previo, null)
          .catch((e) => console.error('sync privada->publica:', e.message));
        if (coleccion !== 'nexgile_audit') {
          const auditId = 'AUD-' + crypto.randomUUID();
          await almacen.upsertRecord('nexgile_audit', auditId, {
            id: auditId, action: 'Borrar ' + coleccion.replace('nexgile_', ''),
            module: 'VIGIA ADMIN',
            detail: texto((previo.value && (previo.value.name || previo.value.title ||
              previo.value.email)) || id, 200),
            by: texto(sesionAdmin.usuario || 'admin', 160), time: ahora()
          }, 'privada').catch(() => {});
        }
      }
      return responder(res, 200, { ok: true, id, data: { ok: true, id } });
    }
    throw new ErrorHttp(400, 'Accion no soportada: ' + accion);
  }

  const servidor = http.createServer(async (req, res) => {
    try {
      aplicarCors(req, res, env);
      if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
      const url = new URL(req.url, 'http://localhost');
      const ruta = url.pathname.replace(/\/+$/, '') || '/';

      if (ruta === '/api/salud' || ruta === '/health') {
        /* Publica y minima: el detalle de la base y la configuracion
           solo se ve con sesion de admin en /api/admin/salud. */
        return responder(res, 200, {
          ok: true, servicio: 'Nexgile + VIGIA', version: VERSION, hora: ahora()
        });
      }
      if (ruta === '/api/admin/salud' && req.method === 'GET') {
        await exigirAdmin(req);
        return responder(res, 200, {
          ok: true, servicio: 'Nexgile + VIGIA', version: VERSION,
          baseDatos: almacen.tipo,
          baseDatosDetalle: almacen.descripcion || null,
          supabaseConfigurado: !!(env.SUPABASE_URL && env.SUPABASE_ANON_KEY),
          adminConfigurado: adminConfigurado(env),
          paypalConfigurado: paypalConfigurado(env),
          paypalModo: paypalModo(env, null),
          registroAbierto: String(env.VIGIA_REGISTRO_ABIERTO || '').toLowerCase() !== 'false',
          respaldoAutomatico: String(env.RESPALDO_AUTOMATICO || '').toLowerCase() !== 'false',
          hora: ahora()
        });
      }
      if (ruta === '/api/admin/respaldo' && req.method === 'GET') {
        await exigirAdmin(req);
        const { datos } = await datosRespaldo(almacen);
        return responder(res, 200, JSON.stringify(datos, null, 2), {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="vigia-respaldo-' +
            hoyISO() + '.json"'
        });
      }
      if (ruta === '/api/admin/respaldo' && req.method === 'POST') {
        await exigirAdmin(req);
        const respaldo = await crearRespaldo(almacen, 'manual');
        return responder(res, 201, { ok: true, respaldo });
      }
      if (ruta === '/api/admin/respaldos' && req.method === 'GET') {
        await exigirAdmin(req);
        const lista = await almacen.listRecords('nexgile_respaldos', 10);
        return responder(res, 200, {
          ok: true,
          respaldos: lista.map((r) => ({
            id: r.id, creadoEn: r.value.creadoEn, origen: r.value.origen,
            resumen: r.value.resumen
          }))
        });
      }

      if (ruta === '/' || ruta === '/publica') {
        return responder(res, 200, leerHtml(RUTA_PUBLICA));
      }
      if (ruta === '/privada' || ruta === '/admin') {
        const marcaPuente = '<script data-nexgile-puente-backend>';
        const crudo = leerHtml(RUTA_PRIVADA);
        const config = '<script>window.NEXGILE_CONFIG={backend:true,apiBase:""};</script>';
        const html = crudo.includes(marcaPuente)
          ? crudo.replace(marcaPuente, config + marcaPuente)
          : crudo.replace('</head>', config + '</head>');
        return responder(res, 200, html);
      }
      if (ruta.endsWith('/03-Compartido/01-configuracion.js') || ruta === '/03-Compartido/01-configuracion.js') {
        const config = {
          supabaseUrl: String(env.SUPABASE_URL || ''),
          supabaseAnonKey: String(env.SUPABASE_ANON_KEY || ''),
          apiUrl: '',
          registroAbierto: String(env.VIGIA_REGISTRO_ABIERTO || '').toLowerCase() !== 'false',
          mesesGratis: 1
        };
        return responder(res, 200,
          'window.VIGIA_CONFIG = ' + JSON.stringify(config).replace(/</g, '\\u003c') + ';\n',
          { 'Content-Type': 'application/javascript; charset=utf-8' });
      }

      if (ruta === '/03-Compartido/manifest.webmanifest' ||
          ruta.endsWith('/03-Compartido/manifest.webmanifest')) {
        return responder(res, 200,
          fs.readFileSync(path.join(RAIZ, '02-Frontend', '03-Compartido', 'manifest.webmanifest'), 'utf8'),
          { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      }
      if (ruta === '/service-worker.js') {
        return responder(res, 200,
          fs.readFileSync(path.join(RAIZ, '02-Frontend', '03-Compartido', 'service-worker.js'), 'utf8'),
          { 'Content-Type': 'application/javascript; charset=utf-8', 'Service-Worker-Allowed': '/' });
      }
      if (ruta === '/03-Compartido/icon-192.png' || ruta === '/03-Compartido/icon-512.png') {
        const icono = ruta.endsWith('512.png') ? 'icon-512.png' : 'icon-192.png';
        return responder(res, 200,
          fs.readFileSync(path.join(RAIZ, '02-Frontend', '03-Compartido', icono)),
          { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      }


      /* ----- cobro PayPal: alquiler desde la app publica ----- */
      if (ruta === '/api/pagos/config' && req.method === 'GET') {
        const config = await leerConfigCobro(almacen);
        const salida = configCobroPublica(env, config);
        salida.mesesGratis = 1;
        if (req.headers.authorization) {
          try {
            const usuario = await usuarioPublico(req);
            salida.acceso = resumenAcceso(await accesoCliente(almacen, usuario, false));
          } catch (e) { /* sin sesion valida solo van los precios */ }
        }
        return responder(res, 200, salida);
      }
      if (ruta === '/api/pagos/paypal/crear-orden' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const config = await leerConfigCobro(almacen);
        if (!config.activo) throw new ErrorHttp(503, 'El cobro por PayPal esta desactivado en Configuracion.');
        const plan = PLANES_ALQUILER.find((x) => x.id === String(cuerpo.plan || '').toLowerCase());
        if (!plan) throw new ErrorHttp(400, 'Plan de alquiler no valido.');
        const precio = config.planes[plan.id].precio;
        const dias = config.planes[plan.id].dias;
        if (!(precio > 0)) throw new ErrorHttp(503, 'El precio del plan ' + plan.nombre + ' todavia no esta puesto en Configuracion > Cobro PayPal.');
        if (!paypalConfigurado(env)) {
          throw new ErrorHttp(503, 'PayPal esta listo pero falta conectar PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET en Render > Environment.');
        }
        limitar(req, 'paypal:' + usuario.id, 20);
        const modo = paypalModo(env, config);
        const pagoId = 'PAY-' + crypto.randomUUID().slice(0, 8).toUpperCase();
        const clienteId = idCorto('CL', usuario.id);
        const origen = String(req.headers.origin || ('https://' + String(req.headers.host || '')));
        const respuesta = await paypalPedir(env, modo, '/v2/checkout/orders', 'POST', {
          intent: 'CAPTURE',
          purchase_units: [{
            reference_id: pagoId,
            invoice_id: pagoId,
            custom_id: clienteId + '|' + plan.id + '|' + dias,
            description: 'Alquiler VIGIA · Plan ' + plan.nombre + ' · ' + dias + ' dias',
            amount: { currency_code: config.moneda, value: precio.toFixed(2) }
          }],
          application_context: {
            brand_name: 'VIGIA', user_action: 'PAY_NOW',
            return_url: origen + '/?pago=paypal-ok',
            cancel_url: origen + '/?pago=paypal-cancelado'
          }
        }, { 'PayPal-Request-Id': pagoId });
        if ((respuesta.status !== 200 && respuesta.status !== 201) || !respuesta.datos || !respuesta.datos.id) {
          throw new ErrorHttp(502, 'PayPal no creo la orden de cobro.');
        }
        const pago = {
          id: pagoId, proveedor: 'PayPal', estado: 'Creada', modo,
          ordenId: String(respuesta.datos.id), clienteId,
          usuarioId: usuario.id, email: texto(usuario.email, 200),
          nombre: texto(usuario.nombre, 160), plan: plan.nombre, planId: plan.id,
          monto: precio, moneda: config.moneda, dias, fecha: ahora()
        };
        await almacen.upsertRecord('nexgile_payments', pagoId, pago, 'publica');
        return responder(res, 201, {
          ok: true, ordenId: pago.ordenId, pagoId, plan: plan.nombre,
          monto: precio, moneda: config.moneda, dias,
          clientId: String(env.PAYPAL_CLIENT_ID).trim(), modo
        });
      }
      if (ruta === '/api/pagos/paypal/capturar' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const ordenId = texto(cuerpo.ordenId, 120).trim();
        if (!ordenId) throw new ErrorHttp(400, 'Falta la orden de PayPal.');
        const pagos = await almacen.listRecords('nexgile_payments', 5000);
        const registro = pagos.find((x) => x.value && x.value.ordenId === ordenId);
        if (!registro) throw new ErrorHttp(404, 'Esa orden no existe en VIGIA.');
        const pago = registro.value;
        if (String(pago.usuarioId) !== String(usuario.id)) {
          throw new ErrorHttp(403, 'Esa orden pertenece a otra cuenta.');
        }
        if (pago.estado === 'Completado') {
          return responder(res, 200, { ok: true, yaEstaba: true, pago });
        }
        if (!paypalConfigurado(env)) {
          throw new ErrorHttp(503, 'PayPal esta listo pero falta conectar PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET en Render > Environment.');
        }
        const modo = pago.modo === 'live' ? 'live' : 'sandbox';
        const respuesta = await paypalPedir(env, modo,
          '/v2/checkout/orders/' + encodeURIComponent(ordenId) + '/capture', 'POST', {},
          { 'PayPal-Request-Id': pago.id + '-capture' });
        const datos = respuesta.datos || {};
        const unidad = Array.isArray(datos.purchase_units) ? datos.purchase_units[0] : null;
        const captura = unidad && unidad.payments && Array.isArray(unidad.payments.captures)
          ? unidad.payments.captures[0] : null;
        if (respuesta.status !== 200 && respuesta.status !== 201 ||
            datos.status !== 'COMPLETED' || !captura || captura.status !== 'COMPLETED') {
          throw new ErrorHttp(502, 'PayPal no completo el cobro. No se activo ningun alquiler.');
        }
        const montoCapturado = numero(captura.amount && captura.amount.value, 0);
        const monedaCapturada = String(captura.amount && captura.amount.currency_code || '');
        if (Math.abs(montoCapturado - numero(pago.monto, 0)) > 0.01 || monedaCapturada !== pago.moneda) {
          throw new ErrorHttp(502, 'El monto capturado por PayPal no coincide con el alquiler. Revisa el pago en PayPal.');
        }
        const pagador = datos.payer || {};
        const pagoCompleto = Object.assign({}, pago, {
          estado: 'Completado', capturaId: String(captura.id || ''),
          pagadorEmail: texto(pagador.email_address, 200),
          pagadorId: texto(pagador.payer_id, 120), completadoEn: ahora()
        });
        await almacen.upsertRecord('nexgile_payments', pago.id, pagoCompleto, 'publica');
        const previoCliente = await almacen.getRecord('nexgile_clients', pago.clienteId);
        const clientePrevio = previoCliente ? previoCliente.value : {};
        const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
        const vencimientoPrevio = clientePrevio.expiry ? new Date(clientePrevio.expiry + 'T00:00:00') : null;
        const baseFecha = vencimientoPrevio && vencimientoPrevio > hoy ? vencimientoPrevio : hoy;
        const nuevoVencimiento = new Date(baseFecha.getTime() + numero(pago.dias, 30) * 86400000)
          .toISOString().slice(0, 10);
        const cliente = Object.assign({}, clientePrevio, {
          id: pago.clienteId,
          name: clientePrevio.name || texto(usuario.nombre || usuario.email, 160),
          email: clientePrevio.email || texto(usuario.email, 200),
          plan: pago.plan, status: 'Activo',
          start: clientePrevio.start || hoy.toISOString().slice(0, 10),
          expiry: nuevoVencimiento,
          prueba: clientePrevio.prueba
            ? Object.assign({}, clientePrevio.prueba, { terminada: true }) : undefined,
          ultimoPago: {
            id: pago.id, proveedor: 'PayPal', monto: pago.monto,
            moneda: pago.moneda, fecha: pagoCompleto.completadoEn, ordenId
          }
        });
        await almacen.upsertRecord('nexgile_clients', pago.clienteId, cliente, 'publica');
        const auditId = 'AUD-' + crypto.randomUUID();
        await almacen.upsertRecord('nexgile_audit', auditId, {
          id: auditId, action: 'Cobro PayPal recibido', module: 'Pagos',
          detail: pago.plan + ' · ' + pago.moneda + ' ' + numero(pago.monto, 0).toFixed(2) +
            ' · ' + (pago.email || pago.nombre || pago.clienteId),
          by: texto(usuario.email || usuario.nombre, 160), time: ahora()
        }, 'publica').catch(() => {});
        return responder(res, 200, {
          ok: true, pago: pagoCompleto,
          alquiler: { plan: pago.plan, estado: 'Activo', vencimiento: nuevoVencimiento }
        });
      }
      if (ruta === '/api/pagos/paypal/webhook' && req.method === 'POST') {
        const evento = await leerJson(req);
        const webhookId = String(env.PAYPAL_WEBHOOK_ID || '').trim();
        const configWebhook = await leerConfigCobro(almacen);
        if (paypalModo(env, configWebhook) === 'live' && !webhookId) {
          throw new ErrorHttp(401, 'Webhook de PayPal sin configurar: falta PAYPAL_WEBHOOK_ID en Render.');
        }
        if (webhookId && paypalConfigurado(env)) {
          const verificacion = await paypalPedir(env, paypalModo(env, configWebhook),
            '/v1/notifications/verify-webhook-signature', 'POST', {
              auth_algo: String(req.headers['paypal-auth-algo'] || ''),
              cert_url: String(req.headers['paypal-cert-url'] || ''),
              transmission_id: String(req.headers['paypal-transmission-id'] || ''),
              transmission_sig: String(req.headers['paypal-transmission-sig'] || ''),
              transmission_time: String(req.headers['paypal-transmission-time'] || ''),
              webhook_id: webhookId, webhook_event: evento
            });
          if (!verificacion.datos || verificacion.datos.verification_status !== 'SUCCESS') {
            throw new ErrorHttp(401, 'Webhook de PayPal no verificado.');
          }
        }
        const eventoId = texto(evento.id, 160) || ('EV-' + crypto.randomUUID());
        await almacen.upsertRecord('nexgile_payment_events', eventoId, {
          id: eventoId, proveedor: 'PayPal',
          tipo: texto(evento.event_type, 160), fecha: ahora(),
          recursoId: texto(evento.resource && evento.resource.id, 160),
          estado: texto(evento.resource && evento.resource.status, 80)
        }, 'publica');
        return responder(res, 200, { ok: true });
      }

      if (ruta === '/api/estado' && req.method === 'GET') {
        const usuario = await usuarioPublico(req);
        const acceso = resumenAcceso(await accesoCliente(almacen, usuario, true));
        const guardado = await almacen.getEstado(usuario.id);
        if (!guardado) return responder(res, 200, { estado: null, version: 0, acceso });
        return responder(res, 200, {
          estado: guardado.estado, version: guardado.version,
          actualizadoEn: guardado.actualizadoEn, acceso
        });
      }
      if (ruta === '/api/estado' && req.method === 'PUT') {
        const usuario = await usuarioPublico(req);
        const estado = await leerJson(req);
        if (!esObjeto(estado) || !Array.isArray(estado.obras)) {
          throw new ErrorHttp(400, 'El estado debe ser un objeto con la lista de obras.');
        }
        if (estado.obras.length > 500 || (Array.isArray(estado.entradas) && estado.entradas.length > 5000)) {
          throw new ErrorHttp(413, 'El estado supera el tamano permitido.');
        }
        const acceso = await accesoCliente(almacen, usuario, true);
        if (!acceso.permitido) throw new ErrorHttp(402, mensajeAcceso(acceso));
        const versionEsperada = numero(req.headers['x-vigia-version'], 0);
        const resultado = await almacen.putEstado(usuario, estado, versionEsperada);
        const sync = await sincronizarPublicaAPrivada(almacen, usuario, estado)
          .catch((e) => { console.error('sync publica->privada:', e.message); return null; });
        return responder(res, 200, { ok: true, version: resultado.version, sincronizado: !!sync, proyectos: sync ? sync.proyectos : 0, acceso: resumenAcceso(acceso) });
      }
      if (ruta === '/api/accion' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        const accion = await leerJson(req);
        await almacen.addAccion(usuario, accion);
        const auditoria = {
          id: 'A-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
          time: ahoraCorta(),
          user: texto(usuario.email || usuario.nombre, 200),
          module: 'Conexión Área Pública',
          action: texto(accion.accion, 120) || 'accion',
          detail: texto(
            (accion.detalle && (accion.detalle.boton || accion.detalle.obra || accion.detalle.nombre)) || accion.accion || '',
            500
          ),
          result: 'Exitoso'
        };
        await almacen.upsertRecord('nexgile_audit', auditoria.id, auditoria, 'publica');
        return responder(res, 201, { ok: true });
      }

      if (ruta === '/api/admin/login' && req.method === 'POST') return await iniciarSesionAdmin(req, res);
      if (ruta === '/api/admin/recuperar' && req.method === 'POST') return await recuperarSesionAdmin(req, res);
      if ((ruta === '/api/admin/logout' || ruta === '/api/admin/cerrar-sesion') && req.method === 'POST') {
        return await cerrarSesionAdmin(req, res);
      }
      if (ruta === '/api/admin/sesion' && req.method === 'GET') {
        const sesion = await exigirAdmin(req);
        return responder(res, 200, { ok: true, usuario: sesion.usuario, expiraEn: sesion.expiraEn || null });
      }
      if (ruta === '/api/admin/acciones' && req.method === 'POST') return await accionesAdmin(req, res);
      if (ruta === '/api/admin/estado-comunicacion' && req.method === 'GET') {
        await exigirAdmin(req);
        const clientes = await almacen.listRecords('nexgile_clients', 5000);
        const proyectos = await almacen.listRecords('nexgile_projects', 5000);
        const publicos = proyectos.filter((p) => p.origen === 'publica');
        return responder(res, 200, {
          ok: true, baseDatos: almacen.tipo,
          clientes: clientes.length,
          proyectosTotales: proyectos.length,
          proyectosDesdePublica: publicos.length,
          ultimaSync: publicos.reduce((max, p) => (String(p.updated_at) > max ? String(p.updated_at) : max), '')
        });
      }

      return responder(res, 404, { error: 'Ruta no encontrada: ' + req.method + ' ' + ruta });
    } catch (e) {
      const status = e && Number.isInteger(e.status) && e.status >= 400 && e.status <= 599 ? e.status : 500;
      if (status >= 500) console.error(e);
      return responder(res, status, { error: e.message || 'Error interno.' });
    }
  });
  return servidor;
}

async function main() {
  const env = process.env;
  if (env.NODE_ENV === 'production') {
    const faltan = [];
    if (!env.DATABASE_URL) faltan.push('DATABASE_URL');
    if (!env.SUPABASE_URL) faltan.push('SUPABASE_URL');
    if (!env.SUPABASE_ANON_KEY) faltan.push('SUPABASE_ANON_KEY');
    if (!claveAdminEsperada(env) && !adminConfigurado(env)) faltan.push('ADMIN_PASSWORD');
    if (faltan.length) {
      console.error('Faltan variables de entorno en produccion: ' + faltan.join(', ') + '.');
      process.exit(1);
    }
  }
  let almacen;
  if (env.DATABASE_URL) {
    almacen = new AlmacenPostgres(env.DATABASE_URL, env);
  } else if (env.NODE_ENV === 'production') {
    console.error('Falta DATABASE_URL. En produccion los datos deben vivir en PostgreSQL, no en un archivo.');
    process.exit(1);
  } else {
    almacen = new AlmacenArchivo(env.DATA_FILE || path.join(__dirname, 'datos-locales.json'));
    console.log('Sin DATABASE_URL: usando archivo local solo para desarrollo.');
  }
  await almacen.init();
  if (almacen.descripcion) {
    console.log('Base de datos conectada: ' + almacen.descripcion.host + ':' + almacen.descripcion.puerto +
      ' usuario ' + almacen.descripcion.usuario +
      (almacen.descripcion.usuarioCorregido ? ' (usuario pooler corregido automaticamente)' : ''));
  }
  const puerto = numero(env.PORT, 3000);
  crearServidor({ env, almacen }).listen(puerto, () => {
    console.log('Nexgile + VIGIA escuchando en el puerto ' + puerto);
    console.log('Publica: /   Privada: /privada   Salud: /api/salud');
  });
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = {
  crearServidor, AlmacenArchivo, AlmacenPostgres, normalizarDatabaseUrl,
  parseMonto, parseCoords, sincronizarPublicaAPrivada, sincronizarPrivadaAPublica,
  firmarSesionAdmin, verificarSesionAdmin, adminConfigurado,
  sumarUnMes, accesoCliente, crearRespaldo, datosRespaldo, VERSION
};
