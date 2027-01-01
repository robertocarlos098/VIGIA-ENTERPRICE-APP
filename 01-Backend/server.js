'use strict';
/*
 * Nexgile ConstructIQ + VIGIA: backend unico de comunicacion.
 *
 * Sirve las dos apps sin mezclarlas:
 *   /          -> area publica VIGIA (clientes, sesion Supabase)
 *   /instalar  -> misma area publica, con la opcion Instalar VIGIA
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
const { execFile } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const RUTA_PUBLICA = path.join(RAIZ, '02-Frontend', '01-Publica', 'index.html');
const RUTA_PRIVADA = path.join(RAIZ, '02-Frontend', '02-Privada', 'index.html');
const RUTA_CLIENTE = path.join(RAIZ, '02-Frontend', '04-Cliente', 'index.html');
const RUTA_APP_MOVIL = path.join(RAIZ, '02-Frontend', '06-App-Movil', 'index.html');
const DIR_MOBILE = path.join(RAIZ, '02-Frontend', '05-Mobile');
const { manejarVigiaMobile } = require('./vigia-mobile-api');
const LIMITE_CUERPO = 25 * 1024 * 1024;
const COLECCIONES_SINGLETON = new Set([
  'nexgile_settings', 'nexgile_profile', 'nexgile_payment_method', 'nexgile_notify_config',
  'nexgile_actualizacion_software'
]);
/* Colecciones internas: no se listan, editan ni borran desde el panel.
   nexgile_pruebas guarda el mes gratis de cada cliente para que borrar
   su ficha no le regale otro mes. nexgile_respaldos guarda las copias. */
const COLECCIONES_PROTEGIDAS = new Set([
  'nexgile_sesiones_revocadas', 'nexgile_pruebas', 'nexgile_respaldos'
]);
const VERSION = '4.12.119UI';

function ahora() { return new Date().toISOString(); }
function ahoraCorta() { return ahora().slice(0, 16).replace('T', ' '); }
function hash(texto) { return crypto.createHash('sha256').update(String(texto)).digest('hex'); }
function idCorto(prefijo, semilla) { return prefijo + '-' + hash(semilla).slice(0, 12).toUpperCase(); }
function esObjeto(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function texto(v, max) { return String(v == null ? '' : v).slice(0, max || 500); }
function numero(v, defecto) { const n = Number(v); return Number.isFinite(n) ? n : (defecto || 0); }
function origenPublico(req, env) {
  const base = String((env && (env.PUBLIC_BASE_URL || env.APP_BASE_URL)) || '').trim();
  if (base) {
    try {
      const u = new URL(base);
      const esLocal = ['localhost', '127.0.0.1'].includes(u.hostname);
      if (u.protocol === 'https:' || (esLocal && u.protocol === 'http:')) return u.origin;
    } catch (e) { /* base no valida: se usa el host de la peticion */ }
  }
  const protoCrudo = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0].trim().toLowerCase();
  const protocolo = (protoCrudo === 'https' || protoCrudo === 'http')
    ? protoCrudo
    : (req.socket && req.socket.encrypted ? 'https' : 'http');
  const host = String(req.headers.host || '').trim();
  return host ? protocolo + '://' + host : '';
}

/* Ejecuta tareas con un limite de concurrencia: sincronizar una obra con
   muchos documentos no debe ser una fila india de consultas, pero tampoco
   debe saturar el pool cuando entran 20-70 ingenieros a la vez. */
async function enLotes(items, limite, fn) {
  const lista = Array.isArray(items) ? items : [];
  let indice = 0;
  const trabajadores = [];
  const cantidad = Math.max(1, Math.min(limite || 4, lista.length || 1));
  for (let i = 0; i < cantidad; i += 1) {
    trabajadores.push((async () => {
      while (indice < lista.length) {
        const actual = lista[indice];
        indice += 1;
        await fn(actual);
      }
    })());
  }
  await Promise.all(trabajadores);
}

/* ------------------------ archivos fuera del estado ------------------------
   Contrato unico de comunicacion para fotos y documentos (PDF):
   el binario vive en Supabase Storage (bucket privado vigia-archivos)
   cuando SUPABASE_SERVICE_ROLE_KEY esta configurada; si falta, queda en
   vigia_fotos (PostgreSQL) como respaldo para no perder archivos.
   En el estado, en los documentos y en el HTML solo queda
   una URL corta /api/archivos/<id>. La ruta vieja /api/fotos/<id> sigue
   sirviendo las fotos ya guardadas. El id es HMAC de propietario + clave
   + contenido: repetir la misma subida da la misma URL (idempotente),
   cambiar el contenido da otra URL y no se puede adivinar. */
const LIMITE_ARCHIVO_BYTES = 4 * 1024 * 1024;
const LIMITE_FOTO_BYTES = LIMITE_ARCHIVO_BYTES;
const MIMES_FOTO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MIMES_ARCHIVO = new Set([...MIMES_FOTO, 'application/pdf']);
function formatoDesdeMime(mime) {
  return ({ 'image/jpeg': 'JPG', 'image/png': 'PNG', 'image/webp': 'WEBP', 'image/gif': 'GIF', 'application/pdf': 'PDF' })[mime] || '';
}
function firmaArchivoValida(mime, buffer) {
  if (!buffer || buffer.length < 4) return false;
  if (mime === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8;
  if (mime === 'image/png') return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  if (mime === 'image/gif') return buffer.toString('ascii', 0, 4) === 'GIF8';
  if (mime === 'image/webp') return buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if (mime === 'application/pdf') return buffer.toString('ascii', 0, 5) === '%PDF-';
  return false;
}
function firmaFotoValida(mime, buffer) { return firmaArchivoValida(mime, buffer); }
function parseArchivoDataUrl(datos) {
  const m = String(datos || '').match(/^data:(image\/(?:jpeg|png|webp|gif)|application\/pdf);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m || !MIMES_ARCHIVO.has(m[1])) throw new ErrorHttp(400, 'El archivo debe ser JPG, PNG, WEBP, GIF o PDF.');
  const buffer = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (!buffer.length) throw new ErrorHttp(400, 'El archivo llego vacio.');
  if (buffer.length > LIMITE_ARCHIVO_BYTES) throw new ErrorHttp(413, 'El archivo supera el tamano permitido (4 MB).');
  if (!firmaArchivoValida(m[1], buffer)) throw new ErrorHttp(400, 'El archivo no coincide con su formato (imagen o PDF valido).');
  return { mime: m[1], buffer, bytes: buffer.length, formato: formatoDesdeMime(m[1]) };
}
function parseFotoDataUrl(datos) { return parseArchivoDataUrl(datos); }
function mimeSeguro(mime) { return MIMES_ARCHIVO.has(mime) ? mime : 'image/jpeg'; }
function idArchivo(env, propietarioId, clave, buffer) {
  const e = env || {};
  const secreto = String(e.VIGIA_FOTO_SECRET || e.ADMIN_SESSION_SECRET || e.ADMIN_API_KEY ||
    e.ADMIN_PASSWORD || hash(String(e.DATABASE_URL || '') + String(e.SUPABASE_URL || '')));
  const huella = buffer ? hash(buffer.toString('base64')) : '';
  return 'f' + crypto.createHmac('sha256', secreto)
    .update(String(propietarioId) + ':' + String(clave || '') + ':' + huella).digest('hex').slice(0, 36);
}
function idFoto(env, usuarioId, clave) { return idArchivo(env, usuarioId, clave, null); }

/* ------------------------- Supabase Storage -------------------------
   Bucket privado: el navegador nunca recibe la clave service_role ni
   una URL publica de Storage. Sube y baja solo el backend, y la app
   sigue usando /api/archivos/<id> con id imposible de adivinar. */
function clavePublicaSupabase(env) {
  const e = env || {};
  return String(e.SUPABASE_ANON_KEY || e.SUPABASE_PUBLISHABLE_KEY || '').trim();
}
function claveSecretaSupabase(env) {
  const e = env || {};
  return String(e.SUPABASE_SERVICE_ROLE_KEY || e.SUPABASE_SECRET_KEY ||
    e.SUPABASE_STORAGE_KEY || '').trim();
}
/* Llaves nuevas sb_publishable/sb_secret: van SOLO en apikey, nunca
   como Bearer (no son JWT). Las viejas eyJ si pueden ir como Bearer.
   Con sesion de usuario, el Bearer es el token del usuario. */
function cabecerasSupabase(clave, tokenUsuario) {
  const h = { apikey: clave };
  if (tokenUsuario) h.Authorization = 'Bearer ' + tokenUsuario;
  else if (!/^sb_(publishable|secret)_/.test(String(clave || ''))) {
    h.Authorization = 'Bearer ' + clave;
  }
  return h;
}
function configStorage(env) {
  const e = env || {};
  const url = String(e.SUPABASE_URL || '').replace(/\/+$/, '');
  const clave = claveSecretaSupabase(e);
  const bucket = String(e.SUPABASE_STORAGE_BUCKET || 'vigia-archivos').trim() || 'vigia-archivos';
  return url && clave ? { url, clave, bucket } : null;
}
function supabaseStorageConfigurado(env) { return !!configStorage(env); }
function extensionDesdeMime(mime) {
  return ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'image/gif': 'gif', 'application/pdf': 'pdf' })[mime] || 'bin';
}
function rutaStorage(propietarioId, id, mime) {
  const dueno = String(propietarioId || 'admin').replace(/[^A-Za-z0-9._-]/g, '_');
  return dueno + '/' + id + '.' + extensionDesdeMime(mime);
}
function cabecerasStorage(cfg) {
  return cabecerasSupabase(cfg.clave);
}
const bucketsListos = new Map();
async function asegurarBucket(cfg) {
  const llave = cfg.url + '|' + cfg.bucket;
  if (!bucketsListos.has(llave)) {
    bucketsListos.set(llave, (async () => {
      const r = await pedirBinario(cfg.url + '/storage/v1/bucket', cabecerasStorage(cfg), {
        method: 'POST', contentType: 'application/json',
        body: JSON.stringify({
          id: cfg.bucket, name: cfg.bucket, public: false,
          file_size_limit: LIMITE_ARCHIVO_BYTES,
          allowed_mime_types: Array.from(MIMES_ARCHIVO)
        })
      });
      const textoRespuesta = r.buffer.toString('utf8');
      if (r.status >= 200 && r.status < 300) return true;
      if (r.status === 409 || /already exists|duplicate/i.test(textoRespuesta)) return true;
      throw new Error('Storage no acepto el bucket ' + cfg.bucket + ' (' + r.status + '): ' + textoRespuesta.slice(0, 200));
    })().catch((e) => { bucketsListos.delete(llave); throw e; }));
  }
  return bucketsListos.get(llave);
}
async function conReintentosStorage(fn) {
  let ultimoError = null;
  for (let intento = 1; intento <= 3; intento += 1) {
    try {
      const r = await fn();
      if (r.status < 500 && r.status !== 429) return r;
      ultimoError = new Error('Storage respondio ' + r.status);
    } catch (e) { ultimoError = e; }
    if (intento < 3) await new Promise((res) => setTimeout(res, intento * 350));
  }
  throw ultimoError || new Error('Storage no respondio.');
}
async function subirAStorage(env, propietarioId, id, archivo) {
  const cfg = configStorage(env);
  if (!cfg) return '';
  await asegurarBucket(cfg);
  const ruta = rutaStorage(propietarioId, id, archivo.mime);
  const r = await conReintentosStorage(() => pedirBinario(
    cfg.url + '/storage/v1/object/' + encodeURIComponent(cfg.bucket) + '/' +
      ruta.split('/').map(encodeURIComponent).join('/'),
    Object.assign(cabecerasStorage(cfg), { 'x-upsert': 'true' }),
    { method: 'POST', contentType: archivo.mime, body: archivo.buffer }
  ));
  if (r.status < 200 || r.status >= 300) {
    throw new Error('Storage rechazo la subida (' + r.status + '): ' + r.buffer.toString('utf8').slice(0, 200));
  }
  return ruta;
}
async function descargarDeStorage(env, ruta) {
  const cfg = configStorage(env);
  if (!cfg || !ruta) return null;
  const r = await conReintentosStorage(() => pedirBinario(
    cfg.url + '/storage/v1/object/' + encodeURIComponent(cfg.bucket) + '/' +
      String(ruta).split('/').map(encodeURIComponent).join('/'),
    cabecerasStorage(cfg), { method: 'GET' }
  ));
  if (r.status === 404) return null;
  if (r.status < 200 || r.status >= 300) {
    throw new Error('Storage rechazo la descarga (' + r.status + ').');
  }
  return r.buffer;
}
async function guardarArchivo(almacen, env, propietario, datos) {
  const archivo = parseArchivoDataUrl(datos && datos.datos);
  const propietarioId = String((propietario && propietario.id) || propietario || 'admin');
  const id = idArchivo(env, propietarioId, datos && datos.clave, archivo.buffer);
  let storagePath = '';
  if (configStorage(env)) {
    try {
      storagePath = await subirAStorage(env, propietarioId, id, archivo);
    } catch (e) {
      /* Storage caido o mal configurado no pierde el archivo: el binario
         queda en la base como respaldo y se avisa en el log. */
      console.error('Supabase Storage no disponible, archivo guardado en base:', e.message);
      storagePath = '';
    }
  }
  await almacen.putFoto({
    id, usuarioId: propietarioId, obraId: texto(datos && datos.obraId, 120),
    nombre: texto(datos && datos.nombre, 200), mime: archivo.mime,
    buffer: storagePath ? Buffer.alloc(0) : archivo.buffer,
    bytes: archivo.bytes, storagePath
  });
  return {
    id, archivoId: id, fotoId: id,
    url: (archivo.mime === 'application/pdf' ? '/api/archivos/' : '/api/fotos/') + id,
    bytes: archivo.bytes, mime: archivo.mime, formato: archivo.formato,
    almacenamiento: storagePath ? 'supabase-storage' : 'base-datos',
    storagePath
  };
}
async function obtenerArchivo(almacen, env, id) {
  const foto = almacen.getFoto ? await almacen.getFoto(id) : null;
  if (!foto) return null;
  if (foto.buffer && foto.buffer.length) return foto;
  if (foto.storagePath) {
    const buffer = await descargarDeStorage(env, foto.storagePath);
    if (buffer && buffer.length) return Object.assign({}, foto, { buffer });
  }
  return foto;
}
async function guardarFoto(almacen, env, usuario, datos) {
  return guardarArchivo(almacen, env, usuario, datos);
}
function esArchivoEnEstado(valor) {
  return typeof valor === 'string' &&
    (valor.startsWith('data:image/') || valor.startsWith('data:application/pdf'));
}
function esFotoEnEstado(valor) { return esArchivoEnEstado(valor); }
function esArchivoSoportado(valor) {
  return typeof valor === 'string' &&
    /^data:(image\/(jpeg|png|webp|gif)|application\/pdf);base64,/.test(valor);
}
function srcArchivoValida(src) {
  if (typeof src !== 'string') return '';
  if (/^\/api\/(?:archivos|fotos)\/f[a-f0-9]{36}$/.test(src)) return src;
  if (esArchivoSoportado(src) && src.length < 6000000) return src;
  return '';
}
function srcFotoValida(src) { return srcArchivoValida(src); }
function idDesdeSrcArchivo(src) {
  const m = String(src || '').match(/^\/api\/(?:archivos|fotos)\/(f[a-f0-9]{36})$/);
  return m ? m[1] : '';
}
function tamanoArchivo(src, bytes) {
  const n = numero(bytes, 0);
  if (n > 0) return Math.max(1, Math.round(n / 1024)) + ' KB';
  if (src && esArchivoEnEstado(src)) return Math.max(1, Math.round(src.length * 0.75 / 1024)) + ' KB';
  return '—';
}
function tamanoFoto(src, bytes) { return tamanoArchivo(src, bytes); }
function formatoDesdeSrc(src, nombre) {
  const s = String(src || '');
  if (s.startsWith('data:application/pdf')) return 'PDF';
  if (s.startsWith('data:image/')) {
    return texto(s.slice(11, s.indexOf(';')), 20).toUpperCase().replace('JPEG', 'JPG');
  }
  return texto(String(nombre || '').split('.').pop(), 10).toUpperCase();
}
/* Red de seguridad del servidor: aunque un cliente viejo mande el estado
   con fotos o PDF en base64, aqui salen del JSON antes de guardarlo.
   Cubre fotos de obra, foto de incidencia, adjunto de bitacora y adjunto
   de evidencia. Si se pasa un mapa, guarda huella->resultado para poder
   aplicar las mismas URL sobre la version mas reciente del estado. */
async function extraerArchivosDelEstado(almacen, env, usuario, estado, mapa) {
  const tareas = [];
  const agregar = (clave, obraId, nombre, datos, aplicar) => {
    /* Un formato no soportado (HEIC viejo, SVG, TIFF) no bloquea la
       sincronizacion completa: queda en el estado y el resto si viaja. */
    if (!esArchivoSoportado(datos)) return;
    tareas.push({ clave, obraId: String(obraId || ''), nombre: nombre || 'Archivo', datos, aplicar });
  };
  const aplicarEn = (obj, campo) => (r) => {
    obj[campo] = r.url; obj.archivoId = r.id; obj.fotoId = r.id;
    obj.bytes = r.bytes; obj.formato = r.formato; obj.mime = r.mime;
  };
  /* Recorrido completo: cualquier adjunto o foto de cualquier modulo
     (planos, visitas, ensayos, asistencia, vencimientos, firmas...)
     sale del estado igual que fotos y evidencias. */
  const recorrer = (nodo, ruta, obraId) => {
    if (Array.isArray(nodo)) {
      nodo.forEach((x, idx) => recorrer(x, ruta + ':' + idx, obraId));
      return;
    }
    if (!esObjeto(nodo)) return;
    const obraAqui = ruta.startsWith('estado:obras:') && nodo.id && ruta.split(':').length === 3
      ? String(nodo.id) : obraId;
    for (const campo of Object.keys(nodo)) {
      const valor = nodo[campo];
      if (typeof valor === 'string' && esArchivoSoportado(valor)) {
        /* Misma clave que usa la publica al subir la foto de una obra:
           repetir la subida da la misma URL y no duplica en Storage. */
        const esFotoObra = campo === 'src' && nodo.id && obraAqui &&
          /^estado:obras:\d+:fotos:\d+$/.test(ruta);
        agregar(esFotoObra ? 'obra:' + obraAqui + ':foto:' + nodo.id
          : ruta + ':' + campo + ':' + hash(valor).slice(0, 16),
          obraAqui || nodo.obra || '', nodo.nombre || nodo.name || 'Archivo',
          valor, aplicarEn(nodo, campo));
      } else if (valor && typeof valor === 'object') {
        recorrer(valor, ruta + ':' + campo, obraAqui);
      }
    }
  };
  recorrer(estado, 'estado', '');
  let extraidos = 0;
  await enLotes(tareas, 4, async (tarea) => {
    try {
      const resultado = await guardarArchivo(almacen, env, usuario, tarea);
      if (mapa) mapa[hash(tarea.datos)] = resultado;
      tarea.aplicar(resultado);
      extraidos += 1;
    } catch (e) {
      /* Un archivo danado no tumba el guardado de todo el estado. */
      console.error('archivo no extraido (' + tarea.nombre + '):', e.message);
    }
  });
  return extraidos;
}
async function extraerFotosDelEstado(almacen, env, usuario, estado) {
  return extraerArchivosDelEstado(almacen, env, usuario, estado);
}
/* Aplica URL ya extraidas sobre otra copia del estado (la mas reciente),
   sin tocar nada mas: solo sustituye el base64 identico por su URL. */
function aplicarUrlsArchivo(estado, mapa) {
  let cambios = 0;
  const revisar = (obj, campo) => {
    if (!esObjeto(obj) || !esArchivoEnEstado(obj[campo])) return;
    const r = mapa[hash(obj[campo])];
    if (!r) return;
    obj[campo] = r.url; obj.archivoId = r.id; obj.fotoId = r.id;
    obj.bytes = r.bytes; obj.formato = r.formato; obj.mime = r.mime;
    cambios += 1;
  };
  const recorrer = (nodo) => {
    if (Array.isArray(nodo)) { nodo.forEach(recorrer); return; }
    if (!esObjeto(nodo)) return;
    for (const campo of Object.keys(nodo)) {
      const valor = nodo[campo];
      if (typeof valor === 'string') revisar(nodo, campo);
      else if (valor && typeof valor === 'object') recorrer(valor);
    }
  };
  recorrer(estado);
  return cambios;
}
/* Migracion de documentos viejos: si un documento de la privada todavia
   trae el binario en src (base64), sale a la tabla de archivos y el
   documento queda con la URL corta. Idempotente por contenido. */
async function extraerArchivoDeDocumento(almacen, env, registro) {
  if (!registro || !esObjeto(registro.value)) return registro;
  const valor = registro.value;
  if (!esArchivoSoportado(valor.src)) return registro;
  const propietarioId = (valor.vigia && valor.vigia.usuarioId) || 'admin';
  const resultado = await guardarArchivo(almacen, env, { id: propietarioId }, {
    clave: 'documento:' + registro.id + ':' + hash(valor.src).slice(0, 16),
    obraId: (valor.vigia && valor.vigia.obraId) || '',
    nombre: valor.name || 'Documento', datos: valor.src
  });
  const limpio = Object.assign({}, valor, {
    src: resultado.url, archivoId: resultado.id, fotoId: resultado.id,
    bytes: resultado.bytes, formato: resultado.formato, mime: resultado.mime,
    size: tamanoArchivo(resultado.url, resultado.bytes)
  });
  return almacen.upsertRecord('nexgile_documents', registro.id, limpio, registro.origen || 'privada');
}
function hoyISO() {
  /* Fecha de Republica Dominicana (UTC-4, sin horario de verano),
     no UTC: con UTC el anuncio vencia a las 8 de la noche local. */
  return new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
}
/* Anuncios: el menu y el control viven solo en el admin. La app publica
   recibe unicamente los anuncios activos y vigentes, ya limpios. */
function enlaceAnuncioValido(valor) {
  let s = texto(valor, 1000).trim();
  if (!s) return '';
  if (/^(www\.|[a-z0-9-]+\.[a-z]{2,}(?:\/|$))/i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : '';
  } catch (e) { return ''; }
}
function imagenAnuncioValida(valor) {
  const s = texto(valor, 6000000).trim();
  if (!s) return '';
  if (/^\/api\/(?:fotos|archivos)\/f[a-f0-9]{36}$/.test(s)) return s;
  if (/^data:image\/(jpeg|png|webp|gif);base64,/.test(s)) return s;
  return enlaceAnuncioValido(s);
}
function fechaAnuncioValida(valor) {
  const s = texto(valor, 10).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
function limpiarAnuncio(valor, id, previo) {
  const titulo = texto(valor && valor.titulo, 120).trim();
  if (!titulo) throw new ErrorHttp(400, 'Escribe el titulo del anuncio.');
  const enlaceCrudo = texto(valor && valor.enlace, 1000).trim();
  const enlace = enlaceAnuncioValido(enlaceCrudo);
  if (enlaceCrudo && !enlace) throw new ErrorHttp(400, 'El enlace del anuncio no es valido. Usa una direccion https://');
  const inicio = fechaAnuncioValida(valor && valor.inicio);
  const fin = fechaAnuncioValida(valor && valor.fin);
  if (inicio && fin && fin < inicio) throw new ErrorHttp(400, 'La fecha final del anuncio no puede ser antes del inicio.');
  return {
    id,
    titulo,
    texto: texto(valor && valor.texto, 500).trim(),
    enlace,
    boton: texto(valor && valor.boton, 40).trim() || (enlace ? 'Ver mas' : ''),
    imagen: imagenAnuncioValida(valor && valor.imagen),
    activo: !(valor && (valor.activo === false || valor.activo === 'no' || valor.activo === 0)),
    inicio,
    fin,
    orden: Math.max(-999, Math.min(999, Math.round(numero(valor && valor.orden, 0)))),
    creadoEn: (previo && previo.value && previo.value.creadoEn) || ahora(),
    actualizadoEn: ahora()
  };
}
/* Terminos de Actualizar software que pone el admin: aviso,
   obligatoria, version minima y novedades para el usuario. */
function limpiarActualizacionSoftware(valor) {
  const minima = texto(valor && valor.versionMinima, 20).trim();
  if (minima && !/^\d+(\.\d+[a-z]*)*$/i.test(minima)) {
    throw new ErrorHttp(400, 'La version minima debe verse como 4.12.74UI.');
  }
  return {
    id: 'main',
    avisoActivo: !(valor && (valor.avisoActivo === false || valor.avisoActivo === 'no' || valor.avisoActivo === 0)),
    obligatoria: !!(valor && (valor.obligatoria === true || valor.obligatoria === 'si' || valor.obligatoria === 1)),
    versionMinima: minima,
    novedades: texto(valor && valor.novedades, 600).trim(),
    actualizadoEn: ahora()
  };
}
function anuncioPublico(registro, hoy) {
  const v = registro && registro.value;
  if (!esObjeto(v) || v.activo === false) return null;
  const inicio = fechaAnuncioValida(v.inicio);
  const fin = fechaAnuncioValida(v.fin);
  if ((inicio && hoy < inicio) || (fin && hoy > fin)) return null;
  const titulo = texto(v.titulo, 120).trim();
  if (!titulo) return null;
  const enlace = enlaceAnuncioValido(v.enlace);
  return {
    id: String(registro.id || v.id || ''),
    titulo,
    texto: texto(v.texto, 500).trim(),
    enlace,
    boton: texto(v.boton, 40).trim() || (enlace ? 'Ver mas' : ''),
    imagen: imagenAnuncioValida(v.imagen).startsWith('data:') ? '' : imagenAnuncioValida(v.imagen),
    orden: numero(v.orden, 0),
    actualizadoEn: registro.updated_at || v.actualizadoEn || ''
  };
}


/* Mensajes del admin para clientes: a todos o a un usuario. Llegan a
   la campana de la app y, si son para todos, tambien al portal. */
function limpiarMensaje(valor, id, previo) {
  const textoMensaje = texto(valor && valor.texto, 1000).trim();
  if (!textoMensaje) throw new ErrorHttp(400, 'Escribe el mensaje para el cliente.');
  const destinoCrudo = texto(valor && valor.destinatario, 80).trim();
  const destinatario = /^CL-[A-Z0-9]+$/.test(destinoCrudo) ? destinoCrudo : 'todos';
  return {
    id,
    titulo: texto(valor && valor.titulo, 120).trim() || 'Mensaje de VIGIA',
    texto: textoMensaje,
    destinatario,
    destinatarioNombre: destinatario === 'todos' ? 'Todos los clientes'
      : texto(valor && valor.destinatarioNombre, 200).trim(),
    activo: !(valor && (valor.activo === false || valor.activo === 'no' || valor.activo === 0)),
    creadoEn: (previo && previo.value && previo.value.creadoEn) || ahora(),
    actualizadoEn: ahora()
  };
}
function mensajePublico(registro, clienteId) {
  const v = registro && registro.value;
  if (!esObjeto(v) || v.activo === false) return null;
  if (v.destinatario && v.destinatario !== 'todos' &&
      String(v.destinatario) !== String(clienteId || '')) return null;
  const textoMensaje = texto(v.texto, 1000).trim();
  if (!textoMensaje) return null;
  return {
    id: String(registro.id || v.id || ''),
    tipo: 'mensaje',
    titulo: texto(v.titulo, 120).trim() || 'Mensaje de VIGIA',
    texto: textoMensaje,
    enlace: '',
    boton: '',
    imagen: '',
    orden: 0,
    creadoEn: v.creadoEn || '',
    actualizadoEn: registro.updated_at || v.actualizadoEn || ''
  };
}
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
  const plan = String(cliente.plan || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return !plan || plan.includes('prueba') || plan.includes('basico') ||
    plan.includes('gratis');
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
  const gratis = !!prueba && !(cliente && (cliente.ultimoPago || cliente.activacionManual));
  let vencimiento = String((cliente && cliente.expiry) || '').slice(0, 10);
  if (gratis) vencimiento = prueba.pruebaHasta;
  if (!vencimiento && prueba) vencimiento = prueba.pruebaHasta;
  const estado = String((cliente && cliente.status) || 'Activo');
  const suspendido = /suspend|cancel|inactiv/i.test(estado);
  const vencido = !!vencimiento && vencimiento < hoy;
  /* Modelo de lanzamiento: la version Basica es gratis siempre, con
     limites. El primer mes regala las funciones extras (Profesional);
     despues, o al vencer un pago, la cuenta baja a Basica sin perder
     sus obras: solo no puede crecer ni usar los extras hasta pagar. */
  const planTexto = String((cliente && cliente.plan) || '').toLowerCase();
  const pagado = !!(cliente && (cliente.ultimoPago || cliente.activacionManual)) &&
    !vencido;
  let nivel = 'basico';
  if (pagado && (planTexto.includes('empresa') || planTexto.includes('empresarial') || planTexto.includes('avanzado'))) {
    nivel = 'empresa';
  }
  else if (pagado) nivel = 'profesional';
  else if (gratis && !vencido) nivel = 'profesional';
  const enPrueba = gratis && !vencido && !pagado;
  const nombrePlan = nivel === 'empresa' ? 'Empresarial'
    : nivel === 'profesional'
      ? (enPrueba ? 'Profesional · mes gratis' : 'Profesional')
      : 'Básica gratis';
  const tipoVencimiento = vencido
    ? ((cliente && (cliente.ultimoPago || cliente.activacionManual)) ? 'pago' : 'prueba')
    : '';
  return {
    clienteId, cliente, prueba,
    enPrueba, tipoVencimiento,
    pruebaHasta: prueba ? prueba.pruebaHasta : '',
    plan: nombrePlan, nivel, limites: limitesPlan(nivel),
    estado, vencimiento, vencido, suspendido,
    permitido: !suspendido
  };
}
function mensajeAcceso(acceso) {
  if (acceso.suspendido) {
    return 'Tu cuenta está suspendida. Comunícate con el administrador de VIGIA.';
  }
  return 'Estás en la versión Básica gratis. Paga Profesional o Empresarial ' +
    'en Ajustes > Planes y pagos para subir más fotos y usar las funciones extras. Tus obras siguen guardadas.';
}
function resumenAcceso(acceso) {
  return {
    plan: acceso.plan, nivel: acceso.nivel, limites: acceso.limites,
    enPrueba: acceso.enPrueba, pruebaHasta: acceso.pruebaHasta,
    vencimiento: acceso.vencimiento, vencido: acceso.vencido,
    tipoVencimiento: acceso.tipoVencimiento || '', permitido: acceso.permitido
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
  const directas = [
    [obra && obra.lat, obra && (obra.lng != null ? obra.lng : obra.lon)],
    [obra && obra.latitud, obra && obra.longitud],
    [obra && obra.gps && obra.gps.lat, obra && obra.gps && (obra.gps.lng != null ? obra.gps.lng : obra.gps.lon)],
    [obra && esObjeto(obra.ubicacion) && obra.ubicacion.lat,
     obra && esObjeto(obra.ubicacion) && (obra.ubicacion.lng != null ? obra.ubicacion.lng : obra.ubicacion.lon)]
  ];
  for (const par of directas) {
    const lat = Number(par[0]), lng = Number(par[1]);
    if (par[0] !== '' && par[0] != null && Number.isFinite(lat) &&
        Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 &&
        (lat !== 0 || lng !== 0)) return { lat, lng };
  }
  const crudo = String((obra && (obra.coords || obra.coordenadas)) || '')
    .trim().replace(';', ',');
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
    this.datos = { estados: {}, acciones: [], records: {}, fotos: {}, enlaces: {}, presencias: {}, historialEstados: [] };
    this.guardadoPendiente = null;
    this.cola = Promise.resolve();
  }
  async init() {
    try {
      const crudo = fs.readFileSync(this.ruta, 'utf8');
      const parsed = JSON.parse(crudo);
      if (esObjeto(parsed)) this.datos = Object.assign(this.datos, parsed);
      if (!esObjeto(this.datos.fotos)) this.datos.fotos = {};
      if (!esObjeto(this.datos.enlaces)) this.datos.enlaces = {};
      if (!esObjeto(this.datos.presencias)) this.datos.presencias = {};
      if (!esObjeto(this.datos.records)) this.datos.records = {};
      if (!esObjeto(this.datos.estados)) this.datos.estados = {};
      if (!Array.isArray(this.datos.acciones)) this.datos.acciones = [];
      if (!Array.isArray(this.datos.historialEstados)) this.datos.historialEstados = [];
    } catch (e) { /* primera vez: arranca vacio */ }
  }
  guardarAhora() {
    if (this.guardadoPendiente) { clearTimeout(this.guardadoPendiente); this.guardadoPendiente = null; }
    const tmp = this.ruta + '.tmp';
    fs.mkdirSync(path.dirname(this.ruta), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.datos));
    fs.renameSync(tmp, this.ruta);
  }
  /* Solo desarrollo local: agrupar escrituras evita reescribir todo el
     archivo por cada documento cuando sincronizan muchos usuarios. En
     produccion manda PostgreSQL y cada escritura es inmediata. */
  guardar() {
    if (this.guardadoPendiente) return;
    this.guardadoPendiente = setTimeout(() => {
      this.guardadoPendiente = null;
      try { this.guardarAhora(); } catch (e) { console.error('guardar archivo local:', e.message); }
    }, 150);
    if (this.guardadoPendiente.unref) this.guardadoPendiente.unref();
  }
  async flush() { this.guardarAhora(); }
  enSerie(fn) {
    const tarea = this.cola.then(fn, fn);
    this.cola = tarea.catch(() => {});
    return tarea;
  }
  async getEstado(usuarioId) { return this.datos.estados[usuarioId] || null; }
  /* Candado 3: antes de pisar un estado, el anterior queda en el
     historial del cliente (ultimas 20 versiones) para poder restaurarlo. */
  archivarEstado(actual, motivo) {
    if (!actual || !actual.estado) return;
    if (!Array.isArray(this.datos.historialEstados)) this.datos.historialEstados = [];
    this.datos.historialEstados.push({
      id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      usuarioId: actual.usuarioId, email: actual.email || '',
      version: actual.version,
      estado: JSON.parse(JSON.stringify(actual.estado)),
      motivo: motivo || 'antes-de-guardar', creadoEn: ahora()
    });
    const delUsuario = this.datos.historialEstados
      .filter((h) => h.usuarioId === actual.usuarioId);
    if (delUsuario.length > MAX_HISTORIAL_ESTADO) {
      const sobran = new Set(delUsuario
        .slice(0, delUsuario.length - MAX_HISTORIAL_ESTADO).map((h) => h.id));
      this.datos.historialEstados = this.datos.historialEstados
        .filter((h) => !sobran.has(h.id));
    }
  }
  async listHistorialEstados(usuarioId, limite) {
    return (this.datos.historialEstados || [])
      .filter((h) => h.usuarioId === usuarioId)
      .slice().reverse().slice(0, limite || MAX_HISTORIAL_ESTADO);
  }
  async listHistorialPorEmail(email, limite) {
    const e = String(email || '').trim().toLowerCase();
    return (this.datos.historialEstados || [])
      .filter((h) => String(h.email || '').toLowerCase() === e)
      .slice().reverse().slice(0, limite || MAX_HISTORIAL_ESTADO);
  }
  async buscarEstadoPorEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    return Object.values(this.datos.estados)
      .find((x) => String(x.email || '').toLowerCase() === e) || null;
  }
  async restaurarHistorialEstado(usuarioId, historialId) {
    return this.enSerie(() => {
      const hist = (this.datos.historialEstados || [])
        .find((h) => h.usuarioId === usuarioId && String(h.id) === String(historialId));
      if (!hist) return null;
      const actual = this.datos.estados[usuarioId];
      if (actual) this.archivarEstado(actual, 'antes-de-restaurar');
      const version = (actual ? actual.version : 0) + 1;
      const estado = JSON.parse(JSON.stringify(hist.estado));
      this.datos.estados[usuarioId] = {
        usuarioId, email: hist.email || (actual && actual.email) || '',
        estado, version, actualizadoEn: ahora()
      };
      this.guardar();
      return { version, estado, email: this.datos.estados[usuarioId].email };
    });
  }
  async putEnlace(enlace) {
    return this.enSerie(() => { this.datos.enlaces[enlace.id] = enlace; this.guardar(); return enlace; });
  }
  async getEnlacePorHash(tokenHash) {
    return Object.values(this.datos.enlaces).find((e) => e.tokenHash === tokenHash) || null;
  }
  async listEnlaces(usuarioId, obraId) {
    return Object.values(this.datos.enlaces)
      .filter((e) => e.usuarioId === usuarioId && (!obraId || e.obraId === obraId))
      .sort((a, b) => String(b.creadoEn).localeCompare(String(a.creadoEn)));
  }
  async revocarEnlace(usuarioId, id) {
    return this.enSerie(() => {
      const e = this.datos.enlaces[id];
      if (!e || e.usuarioId !== usuarioId) return false;
      e.revocado = true; this.guardar(); return true;
    });
  }
  async tocarEnlace(id) {
    const e = this.datos.enlaces[id];
    if (e) { e.ultimoUso = ahora(); this.guardar(); }
  }
  /* Presencia del portal del cliente: quien esta viendo su enlace ahora.
     Solo lectura: nunca toca el estado de la obra. Se limpia a los 7 dias. */
  async putPresencia(presencia) {
    return this.enSerie(() => {
      if (!esObjeto(this.datos.presencias)) this.datos.presencias = {};
      const previa = this.datos.presencias[presencia.id];
      this.datos.presencias[presencia.id] = Object.assign({}, previa || {}, presencia, {
        creadoEn: (previa && previa.creadoEn) || presencia.creadoEn || ahora(),
        ultimoLatido: ahora()
      });
      const limite = Date.now() - 7 * 86400000;
      for (const [id, x] of Object.entries(this.datos.presencias)) {
        if (new Date(x.ultimoLatido || x.creadoEn).getTime() < limite) {
          delete this.datos.presencias[id];
        }
      }
      this.guardar();
      return this.datos.presencias[presencia.id];
    });
  }
  async listEnlacesTodos() {
    return Object.values(this.datos.enlaces || {});
  }
  async listPresencias(filtro) {
    const f = filtro || {};
    return Object.values(this.datos.presencias || {})
      .filter((x) => !f.usuarioId || x.usuarioId === f.usuarioId)
      .sort((a, b) => String(b.ultimoLatido).localeCompare(String(a.ultimoLatido)))
      .slice(0, f.limite || 500);
  }
  async putEstado(usuario, estado, versionEsperada) {
    return this.enSerie(() => {
      const actual = this.datos.estados[usuario.id];
      if (actual && versionEsperada !== actual.version) {
        throw new ErrorHttp(409, 'La obra se actualizo en otro dispositivo. Recarga para ver la version mas reciente antes de guardar.');
      }
      if (actual) this.archivarEstado(actual, 'antes-de-guardar');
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
      this.archivarEstado(actual, 'antes-de-ajuste-servidor');
      actual.estado = estado;
      actual.version += 1;
      actual.actualizadoEn = ahora();
      this.guardar();
      return { version: actual.version };
    });
  }
  async addAccion(usuario, accion) {
    return this.enSerie(() => {
      /* Idempotente: un reintento de la cola offline no duplica. */
      const eventId = accion && accion.eventId ? String(accion.eventId) : '';
      if (eventId && this.datos.acciones.some((a) => a.usuarioId === usuario.id &&
          a.accion && String(a.accion.eventId || '') === eventId)) return;
      this.datos.acciones.push({ usuarioId: usuario.id, email: usuario.email || '', accion, creadoEn: ahora() });
      if (this.datos.acciones.length > 5000) this.datos.acciones = this.datos.acciones.slice(-5000);
      this.guardar();
    });
  }
  async listRecords(coleccion, limite, opciones) {
    const col = this.datos.records[coleccion] || {};
    const lista = Object.values(col)
      .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')))
      .slice(0, limite || 1000);
    if (opciones && opciones.sinDatosRespaldo) {
      return lista.map((r) => {
        const valor = Object.assign({}, r.value || {});
        delete valor.datosGzipBase64;
        return Object.assign({}, r, { value: valor });
      });
    }
    return lista;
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
  async listRecordsPorUsuario(coleccion, usuarioId) {
    const col = this.datos.records[coleccion] || {};
    return Object.values(col).filter((r) => {
      const v = r && r.value && r.value.vigia;
      return v && String(v.usuarioId) === String(usuarioId);
    });
  }
  async buscarRecordPorCampo(coleccion, campo, valor) {
    const col = this.datos.records[coleccion] || {};
    return Object.values(col).find((r) => r && r.value && String(r.value[campo]) === String(valor)) || null;
  }
  async contarRecords(coleccion, origen) {
    const col = this.datos.records[coleccion] || {};
    const lista = Object.values(col).filter((r) => !origen || r.origen === origen);
    return {
      total: lista.length,
      ultima: lista.reduce((max, r) => (String(r.updated_at || '') > max ? String(r.updated_at || '') : max), '')
    };
  }
  async putFoto(foto) {
    return this.enSerie(() => {
      if (!esObjeto(this.datos.fotos)) this.datos.fotos = {};
      if (!esObjeto(this.datos.enlaces)) this.datos.enlaces = {};
      this.datos.fotos[foto.id] = {
        id: foto.id, usuarioId: foto.usuarioId, obraId: foto.obraId || '',
        nombre: foto.nombre || '', mime: foto.mime, bytes: foto.bytes,
        storagePath: foto.storagePath || '',
        datos: foto.buffer ? foto.buffer.toString('base64') : '', creadoEn: ahora()
      };
      this.guardar();
      return { id: foto.id };
    });
  }
  async getFoto(id) {
    const f = (this.datos.fotos || {})[id];
    if (!f) return null;
    return {
      id: f.id, usuarioId: f.usuarioId, obraId: f.obraId, nombre: f.nombre,
      mime: f.mime, bytes: f.bytes, storagePath: f.storagePath || '',
      buffer: Buffer.from(String(f.datos || ''), 'base64')
    };
  }
  async contarFotos() { return Object.keys(this.datos.fotos || {}).length; }
  async contarFotosUsuario(usuarioId) {
    return Object.values(this.datos.fotos || {})
      .filter((f) => String(f.usuarioId) === String(usuarioId)).length;
  }
  async existeFoto(id, usuarioId) {
    const f = (this.datos.fotos || {})[id];
    return !!f && String(f.usuarioId) === String(usuarioId);
  }
  async listFotos() {
    return Object.values(this.datos.fotos || {}).map((f) => ({
      id: f.id, usuarioId: f.usuarioId, obraId: f.obraId, nombre: f.nombre,
      mime: f.mime, bytes: f.bytes, datos: f.datos,
      storagePath: f.storagePath || '', creadoEn: f.creadoEn
    }));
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
    const e = env || process.env;
    const maxPool = Math.max(5, Math.min(30, numero(e.DB_POOL_MAX, 12) || 12));
    this.pool = new Pool({
      connectionString: normalizada.url,
      ssl: /localhost|127\.0\.0\.1/.test(normalizada.url) ? false : { rejectUnauthorized: false },
      max: maxPool,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      query_timeout: 30000,
      keepAlive: true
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
      CREATE TABLE IF NOT EXISTS vigia_estados_historial (
        id BIGSERIAL PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        email TEXT NOT NULL DEFAULT '',
        version INTEGER NOT NULL DEFAULT 0,
        estado JSONB NOT NULL,
        motivo TEXT NOT NULL DEFAULT 'antes-de-guardar',
        creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS vigia_estados_historial_usuario_idx
        ON vigia_estados_historial (usuario_id, id DESC);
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
      CREATE INDEX IF NOT EXISTS vigia_acciones_evento_idx ON vigia_acciones (usuario_id, (accion->>'eventId'));
      CREATE INDEX IF NOT EXISTS nexgile_records_collection_idx ON nexgile_records (collection);
      CREATE INDEX IF NOT EXISTS nexgile_records_usuario_idx
        ON nexgile_records (collection, (value -> 'vigia' ->> 'usuarioId'));
      CREATE TABLE IF NOT EXISTS vigia_fotos (
        id TEXT PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        obra_id TEXT NOT NULL DEFAULT '',
        nombre TEXT NOT NULL DEFAULT '',
        mime TEXT NOT NULL DEFAULT 'image/jpeg',
        datos BYTEA NOT NULL,
        bytes INTEGER NOT NULL DEFAULT 0,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS vigia_fotos_usuario_idx ON vigia_fotos (usuario_id);
      ALTER TABLE vigia_fotos ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS vigia_enlaces (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        usuario_id TEXT NOT NULL,
        obra_id TEXT NOT NULL,
        creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
        expira_en TIMESTAMPTZ NOT NULL,
        revocado BOOLEAN NOT NULL DEFAULT false,
        ultimo_uso TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS vigia_enlaces_usuario_idx ON vigia_enlaces (usuario_id, obra_id);
      ALTER TABLE vigia_enlaces ADD COLUMN IF NOT EXISTS nombre_cliente TEXT NOT NULL DEFAULT '';
      ALTER TABLE vigia_enlaces ADD COLUMN IF NOT EXISTS slug TEXT NOT NULL DEFAULT '';
      CREATE TABLE IF NOT EXISTS vigia_presencias (
        id TEXT PRIMARY KEY,
        enlace_id TEXT NOT NULL DEFAULT '',
        usuario_id TEXT NOT NULL,
        obra_id TEXT NOT NULL DEFAULT '',
        sesion_id TEXT NOT NULL DEFAULT '',
        estado TEXT NOT NULL DEFAULT 'activo',
        dueno_slug TEXT NOT NULL DEFAULT '',
        ruta TEXT NOT NULL DEFAULT '',
        idioma TEXT NOT NULL DEFAULT '',
        plataforma TEXT NOT NULL DEFAULT '',
        pantalla TEXT NOT NULL DEFAULT '',
        zona_horaria TEXT NOT NULL DEFAULT '',
        ip_hash TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
        ultimo_latido TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS vigia_presencias_usuario_idx
        ON vigia_presencias (usuario_id, ultimo_latido DESC);
      CREATE INDEX IF NOT EXISTS vigia_presencias_latido_idx
        ON vigia_presencias (ultimo_latido DESC);
      CREATE INDEX IF NOT EXISTS vigia_acciones_usuario_idx ON vigia_acciones (usuario_id, creado_en DESC);
      CREATE INDEX IF NOT EXISTS vigia_fotos_obra_idx ON vigia_fotos (usuario_id, obra_id);
      CREATE INDEX IF NOT EXISTS vigia_estados_actualizado_idx ON vigia_estados (actualizado_en DESC);
      ALTER TABLE vigia_estados ENABLE ROW LEVEL SECURITY;
      ALTER TABLE vigia_estados_historial ENABLE ROW LEVEL SECURITY;
      ALTER TABLE vigia_acciones ENABLE ROW LEVEL SECURITY;
      ALTER TABLE vigia_fotos ENABLE ROW LEVEL SECURITY;
      ALTER TABLE vigia_enlaces ENABLE ROW LEVEL SECURITY;
      ALTER TABLE vigia_presencias ENABLE ROW LEVEL SECURITY;
      ALTER TABLE nexgile_records ENABLE ROW LEVEL SECURITY;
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
  filaEnlace(f) {
    return f ? {
      id: f.id, tokenHash: f.token_hash, usuarioId: f.usuario_id, obraId: f.obra_id,
      creadoEn: f.creado_en, expiraEn: f.expira_en, revocado: !!f.revocado, ultimoUso: f.ultimo_uso,
      nombreCliente: f.nombre_cliente || '', slug: f.slug || ''
    } : null;
  }
  async putEnlace(enlace) {
    await this.pool.query(
      `INSERT INTO vigia_enlaces
         (id, token_hash, usuario_id, obra_id, expira_en, nombre_cliente, slug)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [enlace.id, enlace.tokenHash, enlace.usuarioId, enlace.obraId, enlace.expiraEn,
       enlace.nombreCliente || '', enlace.slug || '']
    );
    return enlace;
  }
  async getEnlacePorHash(tokenHash) {
    const r = await this.pool.query('SELECT * FROM vigia_enlaces WHERE token_hash = $1', [tokenHash]);
    return this.filaEnlace(r.rows[0]);
  }
  async listEnlaces(usuarioId, obraId) {
    const r = obraId
      ? await this.pool.query(
          'SELECT * FROM vigia_enlaces WHERE usuario_id = $1 AND obra_id = $2 ORDER BY creado_en DESC',
          [usuarioId, obraId])
      : await this.pool.query(
          'SELECT * FROM vigia_enlaces WHERE usuario_id = $1 ORDER BY creado_en DESC', [usuarioId]);
    return r.rows.map((f) => this.filaEnlace(f));
  }
  async revocarEnlace(usuarioId, id) {
    const r = await this.pool.query(
      'UPDATE vigia_enlaces SET revocado = true WHERE id = $1 AND usuario_id = $2', [id, usuarioId]);
    return r.rowCount > 0;
  }
  async tocarEnlace(id) {
    await this.pool.query('UPDATE vigia_enlaces SET ultimo_uso = now() WHERE id = $1', [id])
      .catch(() => {});
  }
  filaPresencia(f) {
    return f ? {
      id: f.id, enlaceId: f.enlace_id, usuarioId: f.usuario_id, obraId: f.obra_id,
      sesionId: f.sesion_id, estado: f.estado, duenoSlug: f.dueno_slug, ruta: f.ruta,
      idioma: f.idioma, plataforma: f.plataforma, pantalla: f.pantalla,
      zonaHoraria: f.zona_horaria, ipHash: f.ip_hash, userAgent: f.user_agent,
      creadoEn: f.creado_en, ultimoLatido: f.ultimo_latido
    } : null;
  }
  async putPresencia(presencia) {
    const r = await this.pool.query(
      `INSERT INTO vigia_presencias
         (id, enlace_id, usuario_id, obra_id, sesion_id, estado, dueno_slug, ruta,
          idioma, plataforma, pantalla, zona_horaria, ip_hash, user_agent, ultimo_latido)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now())
       ON CONFLICT (id) DO UPDATE SET
         enlace_id = EXCLUDED.enlace_id, usuario_id = EXCLUDED.usuario_id,
         obra_id = EXCLUDED.obra_id, sesion_id = EXCLUDED.sesion_id,
         estado = EXCLUDED.estado, dueno_slug = EXCLUDED.dueno_slug,
         ruta = EXCLUDED.ruta, idioma = EXCLUDED.idioma,
         plataforma = EXCLUDED.plataforma, pantalla = EXCLUDED.pantalla,
         zona_horaria = EXCLUDED.zona_horaria, ip_hash = EXCLUDED.ip_hash,
         user_agent = EXCLUDED.user_agent, ultimo_latido = now()
       RETURNING *`,
      [presencia.id, presencia.enlaceId || '', presencia.usuarioId,
       presencia.obraId || '', presencia.sesionId || '', presencia.estado || 'activo',
       presencia.duenoSlug || '', presencia.ruta || '', presencia.idioma || '',
       presencia.plataforma || '', presencia.pantalla || '',
       presencia.zonaHoraria || '', presencia.ipHash || '', presencia.userAgent || '']
    );
    await this.pool.query(
      "DELETE FROM vigia_presencias WHERE ultimo_latido < now() - interval '7 days'")
      .catch(() => {});
    return this.filaPresencia(r.rows[0]);
  }
  async listEnlacesTodos() {
    const r = await this.pool.query('SELECT * FROM vigia_enlaces');
    return r.rows.map((fila) => this.filaEnlace(fila));
  }
  async listPresencias(filtro) {
    const f = filtro || {};
    const r = await this.pool.query(
      `SELECT * FROM vigia_presencias
        WHERE ($1 = '' OR usuario_id = $1)
        ORDER BY ultimo_latido DESC LIMIT $2`,
      [f.usuarioId || '', f.limite || 500]);
    return r.rows.map((fila) => this.filaPresencia(fila));
  }
  async putEstado(usuario, estado, versionEsperada) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const r = await cliente.query('SELECT * FROM vigia_estados WHERE usuario_id = $1 FOR UPDATE', [usuario.id]);
      const actual = r.rows[0];
      if (actual && versionEsperada !== actual.version) {
        throw new ErrorHttp(409, 'La obra se actualizo en otro dispositivo. Recarga para ver la version mas reciente antes de guardar.');
      }
      if (actual) await this.archivarEstadoTx(cliente, actual, 'antes-de-guardar');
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
      await this.archivarEstadoTx(cliente,
        { usuario_id: usuarioId, email: actual.email, version: actual.version, estado: actual.estado },
        'antes-de-ajuste-servidor');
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
  /* Candado 3 en PostgreSQL: copia del estado anterior dentro de la
     misma transaccion que lo reemplaza; se conservan 20 por cliente. */
  async archivarEstadoTx(cliente, fila, motivo) {
    await cliente.query(
      `INSERT INTO vigia_estados_historial
         (usuario_id, email, version, estado, motivo)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [fila.usuario_id, fila.email || '', fila.version || 0,
       JSON.stringify(fila.estado), motivo || 'antes-de-guardar']
    );
    await cliente.query(
      `DELETE FROM vigia_estados_historial
        WHERE usuario_id = $1 AND id NOT IN (
          SELECT id FROM vigia_estados_historial
           WHERE usuario_id = $1 ORDER BY id DESC LIMIT $2)`,
      [fila.usuario_id, MAX_HISTORIAL_ESTADO]
    );
  }
  filaHistorial(f) {
    return f ? {
      id: String(f.id), usuarioId: f.usuario_id, email: f.email,
      version: f.version, estado: f.estado, motivo: f.motivo,
      creadoEn: f.creado_en instanceof Date ? f.creado_en.toISOString() : f.creado_en
    } : null;
  }
  async listHistorialEstados(usuarioId, limite) {
    const r = await this.pool.query(
      `SELECT * FROM vigia_estados_historial WHERE usuario_id = $1
        ORDER BY id DESC LIMIT $2`,
      [usuarioId, limite || MAX_HISTORIAL_ESTADO]);
    return r.rows.map((f) => this.filaHistorial(f));
  }
  async listHistorialPorEmail(email, limite) {
    const r = await this.pool.query(
      `SELECT * FROM vigia_estados_historial WHERE lower(email) = $1
        ORDER BY id DESC LIMIT $2`,
      [String(email || '').trim().toLowerCase(), limite || MAX_HISTORIAL_ESTADO]);
    return r.rows.map((f) => this.filaHistorial(f));
  }
  async buscarEstadoPorEmail(email) {
    const r = await this.pool.query(
      'SELECT * FROM vigia_estados WHERE lower(email) = $1 LIMIT 1',
      [String(email || '').trim().toLowerCase()]);
    return this.filaEstado(r.rows[0]);
  }
  async restaurarHistorialEstado(usuarioId, historialId) {
    const cliente = await this.pool.connect();
    try {
      await cliente.query('BEGIN');
      const rh = await cliente.query(
        'SELECT * FROM vigia_estados_historial WHERE id = $1 AND usuario_id = $2',
        [historialId, usuarioId]);
      const hist = this.filaHistorial(rh.rows[0]);
      if (!hist) { await cliente.query('ROLLBACK'); return null; }
      const ra = await cliente.query(
        'SELECT * FROM vigia_estados WHERE usuario_id = $1 FOR UPDATE', [usuarioId]);
      const actual = ra.rows[0];
      if (actual) await this.archivarEstadoTx(cliente, actual, 'antes-de-restaurar');
      const version = (actual ? actual.version : 0) + 1;
      const email = hist.email || (actual && actual.email) || '';
      await cliente.query(
        `INSERT INTO vigia_estados (usuario_id, email, estado, version, actualizado_en)
         VALUES ($1, $2, $3::jsonb, $4, now())
         ON CONFLICT (usuario_id) DO UPDATE
           SET email = EXCLUDED.email, estado = EXCLUDED.estado,
               version = EXCLUDED.version, actualizado_en = now()`,
        [usuarioId, email, JSON.stringify(hist.estado), version]
      );
      await cliente.query('COMMIT');
      return { version, estado: hist.estado, email };
    } catch (e) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { cliente.release(); }
  }
  async addAccion(usuario, accion) {
    const eventId = accion && accion.eventId ? String(accion.eventId) : '';
    if (eventId) {
      await this.pool.query(
        `INSERT INTO vigia_acciones (usuario_id, email, accion)
         SELECT $1, $2, $3::jsonb
         WHERE NOT EXISTS (SELECT 1 FROM vigia_acciones
           WHERE usuario_id = $1 AND accion->>'eventId' = $4)`,
        [usuario.id, usuario.email || '', JSON.stringify(accion), eventId]
      );
      return;
    }
    await this.pool.query(
      'INSERT INTO vigia_acciones (usuario_id, email, accion) VALUES ($1, $2, $3::jsonb)',
      [usuario.id, usuario.email || '', JSON.stringify(accion)]
    );
  }
  filaRecord(f) {
    return f ? { id: f.id, collection: f.collection, value: f.value, origen: f.origen, created_at: f.created_at, updated_at: f.updated_at } : null;
  }
  async listRecords(coleccion, limite, opciones) {
    const ligero = !!(opciones && opciones.sinDatosRespaldo);
    const r = await this.pool.query(
      ligero
        ? `SELECT id, collection, origen, created_at, updated_at,
                  (value - 'datosGzipBase64') AS value
             FROM nexgile_records WHERE collection = $1
             ORDER BY updated_at DESC LIMIT $2`
        : 'SELECT * FROM nexgile_records WHERE collection = $1 ORDER BY updated_at DESC LIMIT $2',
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
  async listRecordsPorUsuario(coleccion, usuarioId) {
    const r = await this.pool.query(
      `SELECT * FROM nexgile_records
        WHERE collection = $1 AND value -> 'vigia' ->> 'usuarioId' = $2
        ORDER BY updated_at DESC`,
      [coleccion, String(usuarioId)]
    );
    return r.rows.map((f) => this.filaRecord(f));
  }
  async buscarRecordPorCampo(coleccion, campo, valor) {
    if (!/^[A-Za-z0-9_]+$/.test(String(campo))) return null;
    const r = await this.pool.query(
      'SELECT * FROM nexgile_records WHERE collection = $1 AND value ->> $2 = $3 LIMIT 1',
      [coleccion, String(campo), String(valor)]
    );
    return this.filaRecord(r.rows[0]);
  }
  async contarRecords(coleccion, origen) {
    const r = origen
      ? await this.pool.query(
          'SELECT COUNT(*)::int AS total, MAX(updated_at) AS ultima FROM nexgile_records WHERE collection = $1 AND origen = $2',
          [coleccion, origen])
      : await this.pool.query(
          'SELECT COUNT(*)::int AS total, MAX(updated_at) AS ultima FROM nexgile_records WHERE collection = $1',
          [coleccion]);
    const fila = r.rows[0] || {};
    return { total: numero(fila.total, 0), ultima: fila.ultima || '' };
  }
  async putFoto(foto) {
    await this.pool.query(
      `INSERT INTO vigia_fotos (id, usuario_id, obra_id, nombre, mime, datos, bytes, storage_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE
         SET usuario_id = EXCLUDED.usuario_id, obra_id = EXCLUDED.obra_id,
             nombre = EXCLUDED.nombre, mime = EXCLUDED.mime,
             datos = EXCLUDED.datos, bytes = EXCLUDED.bytes,
             storage_path = EXCLUDED.storage_path`,
      [foto.id, foto.usuarioId, foto.obraId || '', foto.nombre || '', foto.mime,
       foto.buffer || Buffer.alloc(0), foto.bytes, foto.storagePath || '']
    );
    return { id: foto.id };
  }
  async getFoto(id) {
    const r = await this.pool.query('SELECT * FROM vigia_fotos WHERE id = $1', [id]);
    const f = r.rows[0];
    if (!f) return null;
    return {
      id: f.id, usuarioId: f.usuario_id, obraId: f.obra_id, nombre: f.nombre,
      mime: f.mime, bytes: f.bytes, buffer: f.datos,
      storagePath: f.storage_path || ''
    };
  }
  async contarFotos() {
    const r = await this.pool.query('SELECT COUNT(*)::int AS total FROM vigia_fotos');
    return numero(r.rows[0] && r.rows[0].total, 0);
  }
  async contarFotosUsuario(usuarioId) {
    const r = await this.pool.query(
      'SELECT COUNT(*)::int AS total FROM vigia_fotos WHERE usuario_id = $1',
      [String(usuarioId)]);
    return numero(r.rows[0] && r.rows[0].total, 0);
  }
  async existeFoto(id, usuarioId) {
    const r = await this.pool.query(
      'SELECT 1 FROM vigia_fotos WHERE id = $1 AND usuario_id = $2 LIMIT 1',
      [String(id), String(usuarioId)]);
    return r.rows.length > 0;
  }
  async listFotos() {
    const r = await this.pool.query('SELECT * FROM vigia_fotos ORDER BY creado_en');
    return r.rows.map((f) => ({
      id: f.id, usuarioId: f.usuario_id, obraId: f.obra_id, nombre: f.nombre,
      mime: f.mime, bytes: f.bytes, storagePath: f.storage_path || '',
      datos: Buffer.isBuffer(f.datos) ? f.datos.toString('base64') : '',
      creadoEn: f.creado_en
    }));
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
  const listaObra = (clave) => (Array.isArray(obra[clave]) ? obra[clave].filter(esObjeto) : []);
  const partidas = listaObra('presupuesto');
  const gastosPartidas = partidas.reduce((todos, partida) =>
    todos.concat(Array.isArray(partida.gastos) ? partida.gastos.filter(esObjeto) : []), []);
  const presupuestoPartidas = partidas.reduce((total, partida) => total + Math.max(0, numero(partida.presupuesto, 0)), 0);
  const gastosTotal = gastosPartidas.reduce((total, gasto) => total + Math.max(0, numero(gasto.monto, 0)), 0);
  const valuaciones = listaObra('valuaciones');
  const valuacionesTotal = valuaciones.reduce((total, v) => total + Math.max(0, numero(v.monto, 0)), 0);
  const subcontratistas = listaObra('subcontratistas');
  const subcontratosTotal = subcontratistas.reduce((total, x) => total + Math.max(0, numero(x.contrato, 0)), 0);
  const subcontratosPagado = subcontratistas.reduce((total, x) => total +
    (Array.isArray(x.pagos) ? x.pagos.filter(esObjeto) : [])
      .reduce((suma, pago) => suma + Math.max(0, numero(pago.monto, 0)), 0), 0);
  const clima = listaObra('clima');
  const climaHoras = clima.reduce((total, x) => total + Math.max(0, numero(x.horas, 0)), 0);
  const personasPrevistas = obra.personasPrevistas === '' || obra.personasPrevistas == null
    ? null : Math.max(0, Math.round(numero(obra.personasPrevistas, 0)));
  const docsObra = ['evidencias', 'fotos', 'seguridad', 'notas', 'incidencias',
    'planos', 'visitas', 'ensayos', 'asistencia', 'vencimientos', 'clima',
    'valuaciones', 'subcontratistas', 'equipos', 'herramientas', 'almacen']
    .reduce((total, clave) => total + listaObra(clave).length, 0) + partidas.length + gastosPartidas.length;
  const proyecto = {
    id: idCorto('P', usuario.id + ':' + obra.id),
    name: texto(obra.name, 160) || 'Obra sin nombre',
    client: texto(usuario.nombre || usuario.email, 160),
    clientId: clienteId,
    budget: parseMonto(obra.monto) || presupuestoPartidas,
    spent: gastosTotal,
    progress: Math.max(0, Math.min(100, numero(obra.avance, 0))),
    phase: texto(obra.sub, 120) || 'Obra',
    region: texto(obra.zone, 120),
    status: ESTADO_A_STATUS[obra.estado] || 'on-track',
    manager: texto(obra.resp, 160),
    team: personasPrevistas > 0 ? personasPrevistas : 1,
    start: texto(obra.cronoInicio, 10),
    deadline: texto(obra.cronoEntrega, 10),
    penaltyType: (obra.penalidadTipo === 'monto' || obra.penalidadTipo === 'porcentaje') ? obra.penalidadTipo : '',
    penaltyValue: obra.penalidadValor === '' || obra.penalidadValor == null ? '' : Math.max(0, numero(obra.penalidadValor, 0)),
    penaltyCap: obra.penalidadTope === '' || obra.penalidadTope == null ? '' : Math.max(0, Math.min(100, numero(obra.penalidadTope, 0))),
    location: texto(obra.zone, 160),
    published: !obra.archivada,
    photoNote: fotos.length ? texto(fotos[0].name, 160) : '',
    carbon: 0,
    risks: criticas,
    docs: docsObra,
    vigia: {
      usuarioId: usuario.id,
      email: usuario.email || '',
      obraId: String(obra.id),
      code: texto(obra.code, 40),
      coords: texto(obra.coords, 80),
      personasPrevistas,
      notaPersonal: texto(obra.notaPersonal, 300),
      presupuestoPartidas: partidas.length,
      presupuestoTotal: presupuestoPartidas,
      gastosTotal,
      valuacionesTotal,
      subcontratosTotal,
      subcontratosPagado,
      climaHoras,
      fotos: fotos.map((f) => ({ id: String(f.id || ''), name: texto(f.name, 160), fecha: texto(f.fecha, 40), gps: f.gps || null }))
    }
  };
  if (coords) { proyecto.lat = coords.lat; proyecto.lng = coords.lng; }
  return proyecto;
}

function textoCanonico(valor) {
  if (Array.isArray(valor)) return '[' + valor.map(textoCanonico).join(',') + ']';
  if (esObjeto(valor)) {
    return '{' + Object.keys(valor).sort()
      .map((k) => JSON.stringify(k) + ':' + textoCanonico(valor[k])).join(',') + '}';
  }
  return JSON.stringify(valor === undefined ? null : valor);
}
function mismoRegistro(previo, nuevo, ignorar) {
  if (!esObjeto(previo) || !esObjeto(nuevo)) return false;
  const limpiar = (v) => {
    const copia = Object.assign({}, v);
    (ignorar || []).forEach((k) => { delete copia[k]; });
    if (esObjeto(copia.vigia)) {
      copia.vigia = Object.assign({}, copia.vigia);
      delete copia.vigia.ultimaSync;
    }
    return copia;
  };
  return textoCanonico(limpiar(previo)) === textoCanonico(limpiar(nuevo));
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
    plan: acceso.nivel === 'basico' || acceso.enPrueba ? acceso.plan : (previoCliente.plan || acceso.plan),
    start: (previoCliente && previoCliente.start) || (acceso.prueba && acceso.prueba.inicio) || hoy,
    creadoEn: (previoCliente && previoCliente.creadoEn) || (previoCliente ? ((previoCliente.start || hoy) + 'T00:00:00.000Z') : ahora()),
    expiry: acceso.vencimiento || sumarUnMes(hoy),
    status: acceso.suspendido ? acceso.estado : 'Activo',
    vigia: { usuarioId: usuario.id, obras: obras.length, ultimaSync: ahora() }
  });
  if (acceso.prueba && esPlanGratis(previoCliente)) {
    cliente.prueba = {
      inicio: acceso.prueba.inicio, hasta: acceso.prueba.pruebaHasta, mesesGratis: 1
    };
  }
  if (!mismoRegistro(previoCliente, cliente)) {
    await almacen.upsertRecord('nexgile_clients', clienteId, cliente, 'publica');
    if (!previoCliente && typeof globalThis.__vigiaEmitirEvento === 'function') {
      globalThis.__vigiaEmitirEvento('usuarios');
    }
  }

  const vigentes = { nexgile_projects: new Set(), nexgile_documents: new Set(), nexgile_tasks: new Set(), nexgile_gps: new Set() };
  const proyectoPorObra = {};
  /* Una sola lectura por coleccion: sirve para no reescribir lo que no
     cambio y para la limpieza final, sin una consulta por registro. */
  const precargados = {};
  await Promise.all(Object.keys(vigentes).map(async (coleccion) => {
    const existentes = almacen.listRecordsPorUsuario
      ? await almacen.listRecordsPorUsuario(coleccion, usuario.id).catch(() => [])
      : (await almacen.listRecords(coleccion, 5000).catch(() => [])).filter((registro) => {
          const v = registro.value && registro.value.vigia;
          return v && String(v.usuarioId) === String(usuario.id);
        });
    precargados[coleccion] = new Map(existentes.map((r) => [r.id, r]));
  }));
  const guardarSiCambio = async (coleccion, id, valor, previoValor, ignorar) => {
    if (mismoRegistro(previoValor, valor, ignorar)) return;
    await almacen.upsertRecord(coleccion, id, valor, 'publica');
  };

  for (const obra of obras) {
    if (!esObjeto(obra) || !obra.id || obra.eliminadaAdmin) continue;
    const proyecto = proyectoDesdeObra(usuario, obra, entradas, clienteId);
    proyectoPorObra[obra.id] = proyecto;
    vigentes.nexgile_projects.add(proyecto.id);
    const previo = precargados.nexgile_projects.get(proyecto.id) || null;
    if (previo && esObjeto(previo.value)) {
      // Lo que el administrador ajusto en la privada no se pisa con cada sync:
      // gastado, fecha limite, equipo y fase editada se conservan.
      if (!proyecto.vigia.presupuestoPartidas && !proyecto.vigia.gastosTotal) {
        proyecto.spent = numero(previo.value.spent, 0);
      }
      if (!proyecto.budget) proyecto.budget = numero(previo.value.budget, 0);
      if (!proyecto.deadline) proyecto.deadline = texto(previo.value.deadline, 20);
      if (!proyecto.start) proyecto.start = texto(previo.value.start, 20);
      if (proyecto.vigia.personasPrevistas == null) proyecto.team = numero(previo.value.team, 1) || 1;
      if (previo.value.phase && previo.value.phase !== 'Obra' && !obra.sub) proyecto.phase = previo.value.phase;
    }
    await guardarSiCambio('nexgile_projects', proyecto.id, proyecto, previo && previo.value);

    const coords = parseCoords(obra);
    if (coords) {
      const gpsId = idCorto('GPS', usuario.id + ':' + obra.id);
      vigentes.nexgile_gps.add(gpsId);
      await guardarSiCambio('nexgile_gps', gpsId, {
        id: gpsId, project: proyecto.id, projectName: proyecto.name,
        lat: coords.lat, lng: coords.lng, accuracy: null,
        address: texto(obra.zone, 200), by: texto(usuario.email || usuario.nombre, 200),
        time: ahoraCorta(), source: 'VIGIA publica',
        vigia: { usuarioId: usuario.id, obraId: String(obra.id) }
      }, (precargados.nexgile_gps.get(gpsId) || {}).value, ['time']);
    }

    const documentos = [];
    (Array.isArray(obra.evidencias) ? obra.evidencias : []).forEach((x) => {
      if (!esObjeto(x)) return;
      if (String(x.id || '').startsWith('adm-')) return; // ya existe como documento de la privada
      const adjunto = esObjeto(x.adjunto) ? x.adjunto : {};
      const fotoObra = x.fotoId
        ? (Array.isArray(obra.fotos) ? obra.fotos : []).find((f) => esObjeto(f) && String(f.id) === String(x.fotoId))
        : null;
      const src = srcArchivoValida(adjunto.datos || (fotoObra && fotoObra.src) || '');
      const nombreArchivo = texto(adjunto.nombre || (fotoObra && fotoObra.name), 200);
      const formato = texto(adjunto.formato || (fotoObra && fotoObra.formato), 20).toUpperCase() ||
        formatoDesdeSrc(src, nombreArchivo);
      documentos.push({
        semilla: 'evidencia:' + (x.id || x.texto || ''), itemId: texto(x.id, 80),
        name: texto(x.texto, 200) || nombreArchivo || 'Evidencia',
        type: 'Evidencia', status: texto(x.estado, 60) || 'Pendiente',
        date: texto(x.fecha, 20).slice(0, 10) || hoy,
        notes: texto([x.texto, nombreArchivo ? 'Adjunto: ' + nombreArchivo : ''].filter(Boolean).join('\n'), 1000),
        size: tamanoArchivo(src, adjunto.bytes || (fotoObra && fotoObra.bytes)),
        formato, src,
        archivoId: texto(adjunto.archivoId || adjunto.fotoId || (fotoObra && (fotoObra.archivoId || fotoObra.fotoId)) || idDesdeSrcArchivo(src), 80),
        fotoId: texto(adjunto.fotoId || adjunto.archivoId || (fotoObra && (fotoObra.fotoId || fotoObra.archivoId)) || idDesdeSrcArchivo(src), 80),
        bytes: numero(adjunto.bytes || (fotoObra && fotoObra.bytes), 0),
        mime: texto(adjunto.mime || adjunto.tipo || (fotoObra && fotoObra.mime), 80),
        archivoNombre: nombreArchivo
      });
    });
    (Array.isArray(obra.seguridad) ? obra.seguridad : []).forEach((x) => {
      if (!esObjeto(x)) return;
      if (String(x.id || '').startsWith('adm-')) return; // ya existe como documento de la privada
      const adjunto = esObjeto(x.adjunto) ? x.adjunto : {};
      const fotoObra = x.fotoId
        ? (Array.isArray(obra.fotos) ? obra.fotos : []).find((f) => esObjeto(f) && String(f.id) === String(x.fotoId))
        : null;
      const src = srcArchivoValida(adjunto.datos || (fotoObra && fotoObra.src) || '');
      const nombreArchivo = texto(adjunto.nombre || (fotoObra && fotoObra.name), 200);
      const formato = texto(adjunto.formato || (fotoObra && fotoObra.formato), 20).toUpperCase() ||
        formatoDesdeSrc(src, nombreArchivo);
      const detalle = [
        x.descripcion || '',
        x.calle ? 'Calle o tramo: ' + x.calle : '',
        nombreArchivo ? 'Adjunto: ' + nombreArchivo : ''
      ].filter(Boolean).join('\n');
      documentos.push({
        semilla: 'seguridad:' + (x.id || x.descripcion || ''), itemId: texto(x.id, 80),
        name: texto((x.tipo || 'Área segura') + (x.calle ? ' en ' + x.calle : ''), 200),
        type: 'Seguridad', status: texto(x.estado, 60) || 'Activo',
        date: texto(x.fecha, 20).slice(0, 10) || hoy,
        notes: texto(detalle, 1000),
        size: tamanoArchivo(src, adjunto.bytes || (fotoObra && fotoObra.bytes)),
        formato, src,
        archivoId: texto(adjunto.archivoId || adjunto.fotoId || (fotoObra && (fotoObra.archivoId || fotoObra.fotoId)) || idDesdeSrcArchivo(src), 80),
        fotoId: texto(adjunto.fotoId || adjunto.archivoId || (fotoObra && (fotoObra.fotoId || fotoObra.archivoId)) || idDesdeSrcArchivo(src), 80),
        bytes: numero(adjunto.bytes || (fotoObra && fotoObra.bytes), 0),
        mime: texto(adjunto.mime || adjunto.tipo || (fotoObra && fotoObra.mime), 80),
        archivoNombre: nombreArchivo,
        tipoSeguridad: texto(x.tipo, 80), calle: texto(x.calle, 200),
        descripcionSeguridad: texto(x.descripcion, 1000)
      });
    });
    (Array.isArray(obra.notas) ? obra.notas : []).forEach((x) => {
      if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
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
      const src = srcFotoValida(foto.datos);
      const formato = texto(foto.formato, 20).toUpperCase() ||
        (src.startsWith('data:image/') ? texto(src.slice(11, src.indexOf(';')), 20).toUpperCase().replace('JPEG', 'JPG') : '');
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
        size: tamanoFoto(src, foto.bytes),
        formato, src, severidad, tipoIncidencia: texto(x.tipo, 80),
        archivoId: texto(foto.archivoId || foto.fotoId || idDesdeSrcArchivo(src), 80),
        fotoId: texto(foto.fotoId || foto.archivoId || idDesdeSrcArchivo(src), 80),
        bytes: numero(foto.bytes, 0), mime: texto(foto.mime || foto.tipo, 80),
        archivoNombre: texto(foto.nombre, 200),
        ubicacion: texto(x.ubicacion, 200), responsable: texto(x.responsable, 160),
        plazo: texto(x.plazo, 20), personas: numero(x.personas, 0),
        lesiones: !!x.lesiones, estadoIncidencia: cerrada ? 'Cerrada' : 'Abierta',
        cierre: esObjeto(x.cierre) ? x.cierre : null
      });
    });
    (Array.isArray(obra.fotos) ? obra.fotos : []).forEach((f) => {
      if (!esObjeto(f)) return;
      // La foto llega como URL corta /api/fotos/... para verla y descargarla
      // en el admin sin cargar el binario dentro del documento.
      const src = srcFotoValida(f.src);
      const formato = texto(f.formato, 20).toUpperCase() ||
        (src.startsWith('data:image/')
          ? texto(src.slice(11, src.indexOf(';')), 20).toUpperCase().replace('JPEG', 'JPG')
          : texto(String(f.name || '').split('.').pop(), 10).toUpperCase());
      documentos.push({
        semilla: 'foto:' + (f.id || f.name || ''), itemId: texto(f.id, 80),
        name: texto(f.name, 200) || 'Foto de obra', type: 'Foto', status: 'Recibida',
        date: texto(f.fecha, 20).slice(0, 10) || hoy,
        size: tamanoFoto(src, f.bytes),
        formato: formato || 'JPG', src,
        archivoId: texto(f.archivoId || f.fotoId || idDesdeSrcArchivo(src), 80),
        fotoId: texto(f.fotoId || f.archivoId || idDesdeSrcArchivo(src), 80),
        bytes: numero(f.bytes, 0), mime: texto(f.mime, 80),
        archivoNombre: texto(f.name, 200),
        notes: 'Foto subida desde el area publica' + (formato ? ' · Formato ' + formato : '') + '.'
      });
    });
    // Modulos de la obra que antes no llegaban al admin.
    const modulos = [
      ['planos', 'Plano'], ['visitas', 'Visita'], ['ensayos', 'Ensayo'],
      ['asistencia', 'Asistencia'], ['vencimientos', 'Vencimiento']
    ];
    modulos.forEach(([clave, tipo]) => {
      (Array.isArray(obra[clave]) ? obra[clave] : []).forEach((x) => {
        if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
        const adjunto = esObjeto(x.adjunto) ? x.adjunto
          : (esObjeto(x.foto) ? x.foto : {});
        const src = srcArchivoValida(adjunto.datos || adjunto.src || x.src || '');
        const nombreArchivo = texto(adjunto.nombre || adjunto.name, 200);
        const detalle = [x.descripcion, x.texto, x.nota, x.resultado,
          x.visitante, x.responsable, x.ubicacion, x.tipo]
          .filter(Boolean).join(' · ');
        documentos.push({
          semilla: clave + ':' + (x.id || detalle || nombreArchivo),
          itemId: texto(x.id, 80),
          name: texto(x.nombre || x.titulo || detalle || nombreArchivo || tipo, 200),
          type: tipo, status: texto(x.estado, 60) || 'Recibido',
          date: texto(x.fecha || x.vence || x.vencimiento, 20).slice(0, 10) || hoy,
          notes: texto(detalle, 1000),
          size: tamanoArchivo(src, adjunto.bytes),
          formato: texto(adjunto.formato, 20).toUpperCase() ||
            formatoDesdeSrc(src, nombreArchivo),
          src,
          archivoId: texto(adjunto.archivoId || adjunto.fotoId || idDesdeSrcArchivo(src), 80),
          fotoId: texto(adjunto.fotoId || adjunto.archivoId || idDesdeSrcArchivo(src), 80),
          bytes: numero(adjunto.bytes, 0),
          mime: texto(adjunto.mime || adjunto.tipo, 80),
          archivoNombre: nombreArchivo
        });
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
        if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
        const detalle = describir(x);
        if (!detalle) return;
        documentos.push({
          semilla: clave + ':' + (x.id || detalle), itemId: texto(x.id, 80),
          name: texto(detalle, 200), type: tipo,
          status: texto(x.estado || x.severidad, 60) || 'Recibido',
          date: texto(x.fecha, 20).slice(0, 10) || hoy, notes: texto(detalle, 1000),
          nombreBase: texto(x.nombre || x.material, 200), material: texto(x.material, 200),
          cant: numero(x.cant, 0), unidad: texto(x.unidad, 40), minimo: numero(x.minimo, 0),
          rol: texto(x.rol, 120), turno: texto(x.turno, 80)
        });
      });
    });
    const dineroSync = (valor) => 'RD$ ' + numero(valor, 0)
      .toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    (Array.isArray(obra.presupuesto) ? obra.presupuesto : []).forEach((partida) => {
      if (!esObjeto(partida) || String(partida.id || '').startsWith('adm-')) return;
      const gastos = Array.isArray(partida.gastos) ? partida.gastos.filter(esObjeto) : [];
      const totalPartida = Math.max(0, numero(partida.presupuesto, 0));
      const gastadoPartida = gastos.reduce((total, gasto) => total + Math.max(0, numero(gasto.monto, 0)), 0);
      const pctPartida = totalPartida > 0 ? gastadoPartida / totalPartida * 100 : 0;
      const estadoPartida = totalPartida <= 0 ? 'Sin presupuesto'
        : pctPartida > 100 ? 'Excedido' : pctPartida >= 90 ? 'Cerca del límite' : 'En orden';
      documentos.push({
        semilla: 'presupuesto:' + (partida.id || partida.nombre || ''),
        itemId: texto(partida.id, 80),
        name: texto(partida.nombre, 200) || 'Partida', type: 'Presupuesto',
        status: estadoPartida, date: hoy,
        notes: texto('Presupuesto ' + dineroSync(totalPartida) + ' · Gastado ' +
          dineroSync(gastadoPartida) + ' · Restante ' + dineroSync(totalPartida - gastadoPartida), 1000),
        nombreBase: texto(partida.nombre, 200), presupuesto: totalPartida, gastado: gastadoPartida
      });
      gastos.forEach((gasto) => {
        if (String(gasto.id || '').startsWith('adm-')) return;
        documentos.push({
          semilla: 'gasto:' + (gasto.id || (partida.id + ':' + gasto.concepto + ':' + gasto.monto)),
          itemId: texto(gasto.id, 80),
          name: texto(gasto.concepto, 200) || 'Gasto', type: 'Gasto', status: 'Registrado',
          date: texto(gasto.fecha, 20).slice(0, 10) || hoy,
          notes: texto('Partida: ' + texto(partida.nombre, 160) + ' · Monto: ' + dineroSync(gasto.monto), 1000),
          concepto: texto(gasto.concepto, 200), monto: Math.max(0, numero(gasto.monto, 0)),
          partidaId: texto(partida.id, 80), partidaNombre: texto(partida.nombre, 200)
        });
      });
    });
    (Array.isArray(obra.valuaciones) ? obra.valuaciones : []).forEach((x) => {
      if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
      documentos.push({
        semilla: 'valuacion:' + (x.id || x.numero || ''), itemId: texto(x.id, 80),
        name: texto('Valuación ' + texto(x.numero, 60) + (x.periodo ? ' · ' + texto(x.periodo, 80) : ''), 200),
        type: 'Valuación', status: 'Registrada',
        date: texto(x.fecha, 20).slice(0, 10) || hoy,
        notes: texto('Avance ' + numero(x.avanceAnterior, 0) + '% a ' + numero(x.avanceAprobado, 0) +
          '% · A cobrar ' + dineroSync(x.monto) + ' · Contrato ' + dineroSync(x.montoContrato) +
          (x.aprobadoPor ? ' · Aprobó ' + texto(x.aprobadoPor, 120) : ''), 1000),
        numero: texto(x.numero, 80), periodo: texto(x.periodo, 120),
        montoContrato: Math.max(0, numero(x.montoContrato, 0)),
        avanceAnterior: numero(x.avanceAnterior, 0), avanceAprobado: numero(x.avanceAprobado, 0),
        monto: Math.max(0, numero(x.monto, 0)), aprobadoPor: texto(x.aprobadoPor, 160)
      });
    });
    (Array.isArray(obra.subcontratistas) ? obra.subcontratistas : []).forEach((x) => {
      if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
      const pagos = Array.isArray(x.pagos) ? x.pagos.filter(esObjeto) : [];
      const contrato = Math.max(0, numero(x.contrato, 0));
      const pagado = pagos.reduce((total, pago) => total + Math.max(0, numero(pago.monto, 0)), 0);
      documentos.push({
        semilla: 'subcontratista:' + (x.id || x.nombre || ''), itemId: texto(x.id, 80),
        name: texto(x.nombre, 200) || 'Subcontratista', type: 'Subcontratista',
        status: contrato > 0 && pagado >= contrato ? 'Pagado' : 'Activo', date: hoy,
        notes: texto([texto(x.alcance, 300), 'Contrato ' + dineroSync(contrato),
          'Pagado ' + dineroSync(pagado), 'Saldo ' + dineroSync(contrato - pagado)]
          .filter(Boolean).join(' · '), 1000),
        nombreBase: texto(x.nombre, 200), alcance: texto(x.alcance, 500),
        contrato, pagado, saldo: contrato - pagado, monto: contrato
      });
    });
    (Array.isArray(obra.clima) ? obra.clima : []).forEach((x) => {
      if (!esObjeto(x) || String(x.id || '').startsWith('adm-')) return;
      documentos.push({
        semilla: 'clima:' + (x.id || (x.fecha + ':' + x.condicion)), itemId: texto(x.id, 80),
        name: texto(x.condicion, 200) || 'Clima', type: 'Clima', status: 'Registrado',
        date: texto(x.fecha, 20).slice(0, 10) || hoy,
        notes: texto(numero(x.horas, 0) + ' horas perdidas' + (x.nota ? ' · ' + texto(x.nota, 500) : ''), 1000),
        condicion: texto(x.condicion, 120), horas: numero(x.horas, 0), nota: texto(x.nota, 500)
      });
    });
    documentos.forEach((doc) => {
      doc.docId = idCorto('D', usuario.id + ':' + obra.id + ':' + doc.semilla);
      vigentes.nexgile_documents.add(doc.docId);
    });
    await enLotes(documentos, 8, async (doc) => {
      const docId = doc.docId;
      const previoDoc = precargados.nexgile_documents.get(docId) || null;
      await guardarSiCambio('nexgile_documents', docId, {
        id: docId, name: doc.name, project: proyecto.id, type: doc.type,
        size: doc.size || '—', formato: doc.formato || '', src: doc.src || '',
        by: texto(usuario.email || usuario.nombre, 200),
        status: (previoDoc && previoDoc.value && ['Nota','Foto','Equipo','Herramienta','Almacén','Plano','Visita','Ensayo','Asistencia','Vencimiento'].includes(doc.type) && previoDoc.value.status) ? previoDoc.value.status : doc.status,
        date: doc.date, notes: doc.notes, isPublic: true,
        archivoId: doc.archivoId || doc.fotoId || '', fotoId: doc.fotoId || doc.archivoId || '',
        bytes: doc.bytes || 0, mime: doc.mime || '', archivoNombre: doc.archivoNombre || '',
        reviewer: (previoDoc && previoDoc.value && previoDoc.value.reviewer) || '',
        severidad: doc.severidad || '', tipoIncidencia: doc.tipoIncidencia || '',
        ubicacion: doc.ubicacion || '', responsable: doc.responsable || '',
        plazo: doc.plazo || '', personas: doc.personas || 0,
        lesiones: !!doc.lesiones, estadoIncidencia: doc.estadoIncidencia || '',
        cierre: doc.cierre || null,
        tipoSeguridad: doc.tipoSeguridad || '', calle: doc.calle || '',
        descripcionSeguridad: doc.descripcionSeguridad || '',
        nombreBase: doc.nombreBase || '', material: doc.material || '',
        cant: doc.cant || 0, unidad: doc.unidad || '', minimo: doc.minimo || 0,
        rol: doc.rol || '', turno: doc.turno || '',
        presupuesto: doc.presupuesto || 0, gastado: doc.gastado || 0,
        concepto: doc.concepto || '', monto: doc.monto || 0,
        partidaId: doc.partidaId || '', partidaNombre: doc.partidaNombre || '',
        numero: doc.numero || '', periodo: doc.periodo || '',
        montoContrato: doc.montoContrato || 0,
        avanceAnterior: doc.avanceAnterior || 0, avanceAprobado: doc.avanceAprobado || 0,
        aprobadoPor: doc.aprobadoPor || '', alcance: doc.alcance || '',
        contrato: doc.contrato || 0, pagado: doc.pagado || 0, saldo: doc.saldo || 0,
        condicion: doc.condicion || '', horas: doc.horas || 0, nota: doc.nota || '',
        vigia: { usuarioId: usuario.id, obraId: String(obra.id), itemId: doc.itemId || '' }
      }, previoDoc && previoDoc.value);
    });
  }

  const entradasValidas = entradas
    .filter((entrada) => esObjeto(entrada) && entrada.id && !String(entrada.id).startsWith('adm-'))
    .map((entrada) => ({ entrada, tareaId: idCorto('T', usuario.id + ':entrada:' + entrada.id) }));
  entradasValidas.forEach((item) => vigentes.nexgile_tasks.add(item.tareaId));
  await enLotes(entradasValidas, 8, async (item) => {
    const entrada = item.entrada;
    const proyecto = proyectoPorObra[entrada.obra];
    const tareaId = item.tareaId;
    await guardarSiCambio('nexgile_tasks', tareaId, {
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
    }, (precargados.nexgile_tasks.get(tareaId) || {}).value);
  });

  const entradasConAdjunto = entradasValidas.filter(({ entrada }) =>
    esObjeto(entrada.adjunto) && srcArchivoValida(entrada.adjunto.datos));
  entradasConAdjunto.forEach(({ entrada }) => {
    vigentes.nexgile_documents.add(idCorto('D', usuario.id + ':entrada-adjunto:' + entrada.id));
  });
  await enLotes(entradasConAdjunto, 8, async ({ entrada }) => {
    const adjunto = entrada.adjunto;
    const src = srcArchivoValida(adjunto.datos);
    const proyecto = proyectoPorObra[entrada.obra];
    const docId = idCorto('D', usuario.id + ':entrada-adjunto:' + entrada.id);
    const previoDoc = precargados.nexgile_documents.get(docId) || null;
    await guardarSiCambio('nexgile_documents', docId, {
      id: docId,
      name: texto(adjunto.nombre, 200) || 'Adjunto de bitácora',
      project: proyecto ? proyecto.id : '', type: 'Evidencia',
      size: tamanoArchivo(src, adjunto.bytes),
      formato: texto(adjunto.formato, 20).toUpperCase() || formatoDesdeSrc(src, adjunto.nombre),
      src, by: texto(usuario.email || usuario.nombre, 200),
      status: (previoDoc && previoDoc.value && previoDoc.value.status) || texto(entrada.estado, 60) || 'Pendiente',
      date: texto(entrada.fecha, 20).slice(0, 10) || hoy,
      notes: texto(entrada.act, 1000), isPublic: true,
      archivoId: texto(adjunto.archivoId || adjunto.fotoId || idDesdeSrcArchivo(src), 80),
      fotoId: texto(adjunto.fotoId || adjunto.archivoId || idDesdeSrcArchivo(src), 80),
      bytes: numero(adjunto.bytes, 0), mime: texto(adjunto.mime || adjunto.tipo, 80),
      archivoNombre: texto(adjunto.nombre, 200),
      vigia: { usuarioId: usuario.id, obraId: String(entrada.obra || ''), itemId: String(entrada.id) }
    }, previoDoc && previoDoc.value);
  });

  // Limpieza: lo que el cliente borro en la publica desaparece de la privada,
  // pero solo registros que nacieron de este mismo cliente.
  for (const coleccion of Object.keys(vigentes)) {
    const existentes = Array.from(precargados[coleccion].values());
    const sobrantes = existentes.filter((registro) => !vigentes[coleccion].has(registro.id));
    await enLotes(sobrantes, 8, async (registro) => {
      await almacen.deleteRecord(coleccion, registro.id);
    });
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
      if (accion === 'delete') { obra.archivada = true; obra.eliminadaAdmin = true; return true; }
      if (valor.name) obra.name = texto(valor.name, 160);
      if (valor.progress != null) obra.avance = Math.max(0, Math.min(100, numero(valor.progress, obra.avance || 0)));
      if (valor.budget != null && numero(valor.budget, 0) > 0 &&
          numero(valor.budget, 0) !== numero(valor.vigia && valor.vigia.presupuestoTotal, -1)) {
        obra.monto = String(numero(valor.budget, 0));
      }
      if (valor.manager != null) obra.resp = texto(valor.manager, 160);
      if (valor.region) obra.zone = texto(valor.region, 160);
      if (valor.status && STATUS_A_ESTADO[valor.status]) obra.estado = STATUS_A_ESTADO[valor.status];
      if (valor.published != null) obra.archivada = valor.published === false;
      if (valor.start != null) obra.cronoInicio = texto(valor.start, 10);
      if (valor.deadline != null) obra.cronoEntrega = texto(valor.deadline, 10);
      if (valor.penaltyType != null) {
        obra.penalidadTipo = (valor.penaltyType === 'monto' || valor.penaltyType === 'porcentaje') ? valor.penaltyType : '';
      }
      if (valor.penaltyValue != null) {
        obra.penalidadValor = valor.penaltyValue === '' ? '' : Math.max(0, numero(valor.penaltyValue, 0));
      }
      if (valor.penaltyCap != null) {
        obra.penalidadTope = valor.penaltyCap === '' ? '' : Math.max(0, Math.min(100, numero(valor.penaltyCap, 0)));
      }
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
      const listas = ['evidencias', 'seguridad', 'notas', 'incidencias', 'fotos',
        'equipos', 'herramientas', 'almacen', 'planos', 'visitas', 'ensayos',
        'asistencia', 'vencimientos', 'presupuesto', 'valuaciones',
        'subcontratistas', 'clima'];
      let listaNombre = null, indice = -1;
      for (const nombre of listas) {
        if (!Array.isArray(obra[nombre])) continue;
        indice = obra[nombre].findIndex((x) => x && (String(x.id) === idAdm || (itemId && String(x.id) === itemId)));
        if (indice >= 0) { listaNombre = nombre; break; }
      }
      let partidaGasto = null, indiceGasto = -1;
      if (!listaNombre && Array.isArray(obra.presupuesto)) {
        for (const partida of obra.presupuesto) {
          if (!esObjeto(partida) || !Array.isArray(partida.gastos)) continue;
          indiceGasto = partida.gastos.findIndex((x) => x &&
            (String(x.id) === idAdm || (itemId && String(x.id) === itemId)));
          if (indiceGasto >= 0) { partidaGasto = partida; break; }
        }
      }
      if (accion === 'delete') {
        if (partidaGasto) { partidaGasto.gastos.splice(indiceGasto, 1); return true; }
        if (!listaNombre) return false;
        obra[listaNombre].splice(indice, 1);
        return true;
      }
      const textoDoc = texto(valorFinal.notes && valorFinal.notes !== valorFinal.name
        ? valorFinal.notes + ' — ' + (valorFinal.name || '')
        : (valorFinal.notes || valorFinal.name || ''), 1000);
      const srcDoc = srcArchivoValida(valorFinal.src);
      const adjuntoDoc = srcDoc ? {
        nombre: texto(valorFinal.archivoNombre || valorFinal.name, 200) || 'Adjunto',
        tipo: texto(valorFinal.mime, 80) || (valorFinal.formato === 'PDF' ? 'application/pdf' : ''),
        datos: srcDoc,
        archivoId: texto(valorFinal.archivoId || valorFinal.fotoId || idDesdeSrcArchivo(srcDoc), 80),
        fotoId: texto(valorFinal.fotoId || valorFinal.archivoId || idDesdeSrcArchivo(srcDoc), 80),
        bytes: numero(valorFinal.bytes, 0),
        formato: texto(valorFinal.formato, 20).toUpperCase() || formatoDesdeSrc(srcDoc, valorFinal.name),
        mime: texto(valorFinal.mime, 80)
      } : null;
      if (partidaGasto) {
        const gasto = partidaGasto.gastos[indiceGasto];
        if (valorFinal.concepto || valorFinal.name) gasto.concepto = texto(valorFinal.concepto || valorFinal.name, 200);
        if (numero(valorFinal.monto, 0) > 0) gasto.monto = numero(valorFinal.monto, 0);
        if (valorFinal.date) gasto.fecha = texto(valorFinal.date, 20).slice(0, 10);
        return true;
      }
      if (listaNombre) {
        const item = obra[listaNombre][indice];
        const esAdm = String(item.id || '').startsWith('adm-');
        if (listaNombre === 'fotos') {
          if (valorFinal.name) item.name = texto(valorFinal.name, 200);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
          const srcFotoDoc = (srcDoc && valorFinal.formato !== 'PDF' && valorFinal.mime !== 'application/pdf') ? srcDoc : '';
          if (srcFotoDoc) item.src = srcFotoDoc;
        } else if (listaNombre === 'incidencias') {
          if (/aprob|cerrad/i.test(String(valorFinal.status || ''))) {
            item.estado = 'Cerrada';
            item.cierre = item.cierre || { fecha: ahora().slice(0, 10), nota: 'Cerrada desde VIGIA ADMIN', firmadoPor: 'Administrador' };
          } else {
            item.estado = 'Abierta';
            if (/alta|media|baja/i.test(String(valorFinal.status || ''))) item.severidad = texto(valorFinal.status, 40);
          }
          if (adjuntoDoc) item.foto = adjuntoDoc;
        } else if (listaNombre === 'seguridad') {
          item.estado = texto(valorFinal.status, 60) || item.estado || 'Activo';
          if (valorFinal.tipoSeguridad) item.tipo = texto(valorFinal.tipoSeguridad, 80);
          if (valorFinal.calle) item.calle = texto(valorFinal.calle, 200);
          if (valorFinal.descripcionSeguridad) item.descripcion = texto(valorFinal.descripcionSeguridad, 1000);
          if (adjuntoDoc) item.adjunto = adjuntoDoc;
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (listaNombre === 'equipos') {
          if (valorFinal.nombreBase) item.nombre = texto(valorFinal.nombreBase, 200);
          else if (esAdm && valorFinal.name) item.nombre = texto(valorFinal.name, 200);
          if (valorFinal.rol != null && valorFinal.rol !== '') item.rol = texto(valorFinal.rol, 120);
          if (valorFinal.turno) item.turno = texto(valorFinal.turno, 80);
          if (numero(valorFinal.cant, 0) > 0) item.cant = numero(valorFinal.cant, 0);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (listaNombre === 'herramientas') {
          if (valorFinal.nombreBase) item.nombre = texto(valorFinal.nombreBase, 200);
          else if (esAdm && valorFinal.name) item.nombre = texto(valorFinal.name, 200);
          if (numero(valorFinal.cant, 0) > 0) item.cant = numero(valorFinal.cant, 0);
          item.estado = texto(valorFinal.status, 60) || item.estado || 'Buena';
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (listaNombre === 'almacen') {
          if (valorFinal.material) item.material = texto(valorFinal.material, 200);
          else if (esAdm && valorFinal.name) item.material = texto(valorFinal.name, 200);
          if (valorFinal.cant != null && valorFinal.cant !== '') item.cant = numero(valorFinal.cant, 0);
          if (valorFinal.unidad) item.unidad = texto(valorFinal.unidad, 40);
          if (valorFinal.minimo != null && valorFinal.minimo !== '') item.minimo = numero(valorFinal.minimo, 0);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (listaNombre === 'presupuesto') {
          if (valorFinal.nombreBase) item.nombre = texto(valorFinal.nombreBase, 200);
          else if (esAdm && valorFinal.name) item.nombre = texto(valorFinal.name, 200);
          const montoPartida = numero(valorFinal.presupuesto || valorFinal.monto, 0);
          if (montoPartida > 0) item.presupuesto = montoPartida;
          if (!Array.isArray(item.gastos)) item.gastos = [];
        } else if (listaNombre === 'valuaciones') {
          if (valorFinal.numero) item.numero = texto(valorFinal.numero, 80);
          if (valorFinal.periodo) item.periodo = texto(valorFinal.periodo, 120);
          if (numero(valorFinal.montoContrato, 0) > 0) item.montoContrato = numero(valorFinal.montoContrato, 0);
          if (valorFinal.avanceAnterior != null && valorFinal.avanceAnterior !== '') item.avanceAnterior = numero(valorFinal.avanceAnterior, 0);
          if (valorFinal.avanceAprobado != null && valorFinal.avanceAprobado !== '') item.avanceAprobado = numero(valorFinal.avanceAprobado, 0);
          if (numero(valorFinal.monto, 0) > 0) item.monto = numero(valorFinal.monto, 0);
          if (valorFinal.aprobadoPor) item.aprobadoPor = texto(valorFinal.aprobadoPor, 160);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (listaNombre === 'subcontratistas') {
          if (valorFinal.nombreBase) item.nombre = texto(valorFinal.nombreBase, 200);
          else if (esAdm && valorFinal.name) item.nombre = texto(valorFinal.name, 200);
          if (valorFinal.alcance) item.alcance = texto(valorFinal.alcance, 500);
          const montoContrato = numero(valorFinal.contrato || valorFinal.monto, 0);
          if (montoContrato > 0) item.contrato = montoContrato;
          if (!Array.isArray(item.pagos)) item.pagos = [];
        } else if (listaNombre === 'clima') {
          if (valorFinal.condicion) item.condicion = texto(valorFinal.condicion, 120);
          else if (esAdm && valorFinal.name) item.condicion = texto(valorFinal.name, 120);
          if (valorFinal.horas != null && valorFinal.horas !== '') item.horas = numero(valorFinal.horas, 0);
          if (valorFinal.nota != null) item.nota = texto(valorFinal.nota, 500);
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else if (['planos', 'visitas', 'ensayos', 'asistencia', 'vencimientos'].includes(listaNombre)) {
          if (esAdm && valorFinal.name) item.nombre = texto(valorFinal.name, 200);
          if (esAdm && valorFinal.notes) item.descripcion = texto(valorFinal.notes, 1000);
          if (adjuntoDoc) item.adjunto = adjuntoDoc;
          item.estado = texto(valorFinal.status, 60) || item.estado || 'Recibido';
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        } else {
          // Evidencias y notas nacidas en la publica conservan su texto:
          // cambiar el estado en el admin no lo duplica ni lo reescribe.
          if (esAdm && textoDoc) item.texto = textoDoc;
          if (adjuntoDoc) item.adjunto = adjuntoDoc;
          item.estado = texto(valorFinal.status, 60) || item.estado || 'Pendiente';
          if (valorFinal.date) item.fecha = texto(valorFinal.date, 20).slice(0, 10);
        }
        return true;
      }
      if (itemId) return false; // nacio en la publica y ya no existe alli
      const fechaDoc = texto(valorFinal.date, 20).slice(0, 10) || ahora().slice(0, 10);
      const tipoDoc = texto(valorFinal.type, 80);
      const agregar = (clave, item) => {
        if (!Array.isArray(obra[clave])) obra[clave] = [];
        obra[clave].push(item);
        return true;
      };
      if (tipoDoc === 'Nota') {
        return agregar('notas', { id: idAdm, texto: texto(valorFinal.notes || valorFinal.name, 1000), fecha: fechaDoc });
      }
      if (tipoDoc === 'Incidencia') {
        return agregar('incidencias', {
          id: idAdm, tipo: texto(valorFinal.tipoIncidencia, 80) || 'Incidencia',
          descripcion: texto(valorFinal.notes || valorFinal.name, 1000),
          estado: /cerrad/i.test(String(valorFinal.status || '')) ? 'Cerrada' : 'Abierta',
          severidad: /alta|media|baja/i.test(String(valorFinal.severidad || valorFinal.status || ''))
            ? texto(valorFinal.severidad || valorFinal.status, 40) : 'Media',
          fecha: fechaDoc, ubicacion: texto(valorFinal.ubicacion, 200),
          responsable: texto(valorFinal.responsable, 160), foto: adjuntoDoc
        });
      }
      if (tipoDoc === 'Equipo') {
        return agregar('equipos', {
          id: idAdm, nombre: texto(valorFinal.nombreBase || valorFinal.name, 200),
          rol: texto(valorFinal.rol, 120), turno: texto(valorFinal.turno, 80) || 'Jornada completa',
          cant: numero(valorFinal.cant, 0) || 1, fecha: fechaDoc
        });
      }
      if (tipoDoc === 'Herramienta') {
        return agregar('herramientas', {
          id: idAdm, nombre: texto(valorFinal.nombreBase || valorFinal.name, 200),
          cant: numero(valorFinal.cant, 0) || 1,
          estado: texto(valorFinal.status, 60) || 'Buena', fecha: fechaDoc
        });
      }
      if (tipoDoc === 'Almacén' || tipoDoc === 'Almacen') {
        return agregar('almacen', {
          id: idAdm, material: texto(valorFinal.material || valorFinal.name, 200),
          cant: numero(valorFinal.cant, 0), unidad: texto(valorFinal.unidad, 40) || 'u',
          minimo: numero(valorFinal.minimo, 0), fecha: fechaDoc
        });
      }
      if (tipoDoc === 'Presupuesto') {
        return agregar('presupuesto', {
          id: idAdm, nombre: texto(valorFinal.nombreBase || valorFinal.name, 200),
          presupuesto: numero(valorFinal.presupuesto || valorFinal.monto, 0), gastos: []
        });
      }
      if (tipoDoc === 'Gasto') {
        if (!Array.isArray(obra.presupuesto)) obra.presupuesto = [];
        let partida = obra.presupuesto.find((x) => x && valorFinal.partidaId &&
          String(x.id) === String(valorFinal.partidaId));
        if (!partida) partida = obra.presupuesto.find((x) => x && x.nombre === 'General');
        if (!partida) {
          partida = { id: 'adm-general-' + String(referencia.obraId), nombre: 'General', presupuesto: 0, gastos: [] };
          obra.presupuesto.push(partida);
        }
        if (!Array.isArray(partida.gastos)) partida.gastos = [];
        partida.gastos.push({
          id: idAdm, fecha: fechaDoc,
          concepto: texto(valorFinal.concepto || valorFinal.name, 200),
          monto: numero(valorFinal.monto, 0)
        });
        return true;
      }
      if (tipoDoc === 'Subcontratista') {
        return agregar('subcontratistas', {
          id: idAdm, nombre: texto(valorFinal.nombreBase || valorFinal.name, 200),
          alcance: texto(valorFinal.alcance || valorFinal.notes, 500) || 'Registrado desde VIGIA ADMIN',
          contrato: numero(valorFinal.contrato || valorFinal.monto, 0), pagos: []
        });
      }
      if (tipoDoc === 'Valuación' || tipoDoc === 'Valuacion') {
        return agregar('valuaciones', {
          id: idAdm, numero: texto(valorFinal.numero || valorFinal.name, 80),
          periodo: texto(valorFinal.periodo, 120) || fechaDoc,
          montoContrato: numero(valorFinal.montoContrato || valorFinal.monto, 0),
          avanceAnterior: numero(valorFinal.avanceAnterior, 0),
          avanceAprobado: numero(valorFinal.avanceAprobado, 0),
          monto: numero(valorFinal.monto, 0),
          aprobadoPor: texto(valorFinal.aprobadoPor, 160) || 'Administrador', fecha: fechaDoc
        });
      }
      if (tipoDoc === 'Clima') {
        return agregar('clima', {
          id: idAdm, fecha: fechaDoc,
          condicion: texto(valorFinal.condicion || valorFinal.name, 120) || 'Otro',
          horas: numero(valorFinal.horas, 0), nota: texto(valorFinal.nota || valorFinal.notes, 500)
        });
      }
      const moduloAdmin = { Plano: 'planos', Visita: 'visitas', Ensayo: 'ensayos',
        Asistencia: 'asistencia', Vencimiento: 'vencimientos' }[tipoDoc];
      if (moduloAdmin) {
        return agregar(moduloAdmin, {
          id: idAdm, nombre: texto(valorFinal.name, 200),
          descripcion: texto(valorFinal.notes, 1000),
          estado: texto(valorFinal.status, 60) || 'Recibido',
          fecha: fechaDoc, adjunto: adjuntoDoc
        });
      }
      if (valorFinal.type === 'Seguridad') {
        if (!Array.isArray(obra.seguridad)) obra.seguridad = [];
        obra.seguridad.push({
          id: idAdm, tipo: texto(valorFinal.tipoSeguridad, 80) || 'Área segura',
          estado: texto(valorFinal.status, 60) || 'Activo',
          calle: texto(valorFinal.calle, 200),
          descripcion: texto(valorFinal.descripcionSeguridad || valorFinal.notes || valorFinal.name, 1000),
          fecha: texto(valorFinal.date, 20).slice(0, 10) || ahora().slice(0, 10),
          adjunto: adjuntoDoc
        });
        return true;
      }
      if (!Array.isArray(obra.evidencias)) obra.evidencias = [];
      obra.evidencias.push({
        id: idAdm, texto: textoDoc,
        estado: texto(valorFinal.status, 60) || 'Pendiente',
        fecha: texto(valorFinal.date, 20).slice(0, 10) || ahora().slice(0, 10),
        adjunto: adjuntoDoc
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
      method: opts.method || 'GET', headers: cabeceras, timeout: opts.timeout || 8000
    }, (res) => {
      let cuerpo = '';
      res.on('data', (c) => { cuerpo += c; if (cuerpo.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => {
        let datos = null;
        try { datos = JSON.parse(cuerpo); } catch (e) { /* respuesta no JSON */ }
        resolve({ status: res.statusCode, datos, crudo: cuerpo });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (cuerpo) req.write(cuerpo);
    req.end();
  });
}

function pedirBinario(url, headers, opciones) {
  const opts = opciones || {};
  const cuerpo = opts.body == null ? null
    : (Buffer.isBuffer(opts.body) ? opts.body : Buffer.from(String(opts.body), 'utf8'));
  const cabeceras = Object.assign({}, headers || {});
  if (cuerpo) {
    cabeceras['Content-Type'] = opts.contentType || 'application/octet-stream';
    cabeceras['Content-Length'] = cuerpo.length;
  }
  const transporte = String(url).startsWith('http://') ? http : https;
  return new Promise((resolve, reject) => {
    const req = transporte.request(url, {
      method: opts.method || 'GET', headers: cabeceras, timeout: 15000
    }, (res) => {
      const partes = [];
      let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > 8 * 1024 * 1024) { req.destroy(new Error('respuesta demasiado grande')); return; }
        partes.push(c);
      });
      res.on('end', () => resolve({
        status: res.statusCode, buffer: Buffer.concat(partes), headers: res.headers
      }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (cuerpo) req.write(cuerpo);
    req.end();
  });
}

/* ------------------------- registro de usuarios -------------------------
   El registro NO va del navegador directo a Supabase: ese camino depende
   del correo de confirmacion (SMTP de Supabase, con limite de envios) y
   se quedaba esperando hasta dar "Supabase tardo demasiado".
   Aqui el backend crea la cuenta ya confirmada con la clave de servicio
   y devuelve la sesion lista: el usuario entra de una vez, sin correo.
   Si la cuenta ya existia sin confirmar por un intento anterior, se
   confirma y se intenta entrar con la contrasena escrita. */
async function registrarUsuarioSupabase(env, correo, contrasena) {
  const e = env || {};
  const url = String(e.SUPABASE_URL || '').replace(/\/+$/, '');
  const servicio = claveSecretaSupabase(e);
  const anon = clavePublicaSupabase(e);
  if (!url || !servicio) {
    throw new ErrorHttp(503, 'El registro directo está en activación.');
  }
  const cabecerasAdmin = cabecerasSupabase(servicio);
  let creado = null;
  for (let intento = 1; intento <= 2 && !creado; intento += 1) {
    let r;
    try {
      r = await pedirJson(url + '/auth/v1/admin/users', cabecerasAdmin, {
        method: 'POST', timeout: 20000,
        body: {
          email: correo, password: contrasena, email_confirm: true,
          /* Marca de origen: una cuenta creada por el registro publico
             nunca entra como administrador por contrasena, aunque el
             correo coincida con ADMIN_EMAILS. El admin entra por OAuth
             verificado o por una cuenta creada fuera del registro. */
          app_metadata: { vigia_origen: 'registro-publico' },
          user_metadata: { nombre: correo.split('@')[0] }
        }
      });
    } catch (err) {
      if (intento < 2) { await new Promise((res) => setTimeout(res, 700)); continue; }
      break;
    }
    const datos = r.datos || {};
    const textoError = String(datos.msg || datos.message || datos.error_description || datos.error || '');
    if (r.status === 200 || r.status === 201) { creado = datos; break; }
    if (/already.*(registered|exists)|email.*exists|duplicate/i.test(textoError)) {
      creado = { yaExistia: true };
      break;
    }
    if (/password/i.test(textoError)) {
      throw new ErrorHttp(400, 'La contrasena es muy corta o debil. Usa al menos 6 caracteres.');
    }
    if (/email/i.test(textoError) && r.status < 500) {
      throw new ErrorHttp(400, 'Ese correo no es valido para Supabase. Revisalo y vuelve a probar.');
    }
    if ((r.status === 429 || r.status >= 500) && intento < 2) {
      await new Promise((res) => setTimeout(res, 700));
      continue;
    }
    throw new ErrorHttp(502, 'Supabase rechazo el registro (' + r.status + '). Intenta otra vez en unos segundos.');
  }
  if (!creado) {
    throw new ErrorHttp(502, 'Supabase no respondio al registrar. Espera unos segundos e inicia sesion; si no entra, intenta registrarte otra vez.');
  }
  if (creado.yaExistia) {
    /* Cuenta de un intento anterior que quedo sin confirmar: se confirma
       para que no quede trabada esperando un correo que no llego. */
    try {
      const lista = await pedirJson(url + '/auth/v1/admin/users?page=1&per_page=1000',
        cabecerasAdmin, { timeout: 20000 });
      const usuarios = lista.datos && Array.isArray(lista.datos.users) ? lista.datos.users : [];
      const previo = usuarios.find((u) => String(u.email || '').toLowerCase() === correo);
      if (previo && previo.id && !previo.email_confirmed_at) {
        await pedirJson(url + '/auth/v1/admin/users/' + encodeURIComponent(previo.id),
          cabecerasAdmin, { method: 'PUT', timeout: 20000, body: { email_confirm: true } });
      }
    } catch (err) { /* si no se pudo confirmar, el login de abajo lo dira */ }
  }
  let sesion;
  try {
    sesion = await pedirJson(url + '/auth/v1/token?grant_type=password',
      { apikey: anon || servicio },
      { method: 'POST', timeout: 20000, body: { email: correo, password: contrasena } });
  } catch (err) {
    return { ok: true, creado: true };
  }
  if (sesion.status === 200 && sesion.datos && sesion.datos.access_token) {
    const datos = sesion.datos;
    if (!datos.expires_at && datos.expires_in) {
      datos.expires_at = Math.floor(Date.now() / 1000) + Number(datos.expires_in);
    }
    return datos;
  }
  if (creado.yaExistia) {
    throw new ErrorHttp(409, 'Ese correo ya esta registrado. Inicia sesion con tu contrasena.');
  }
  return { ok: true, creado: true };
}
function crearValidadorSupabase(env) {
  const cache = new Map();
  return async function validar(token) {
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const anon = clavePublicaSupabase(env);
    if (!url || !anon) throw new ErrorHttp(503, 'El servidor no tiene configurado Supabase (SUPABASE_URL y SUPABASE_ANON_KEY).');
    if (!token) throw new ErrorHttp(401, 'Falta la sesion. Inicia sesion de nuevo.');
    const clave = hash(token);
    const enCache = cache.get(clave);
    if (enCache && enCache.expira > Date.now()) return enCache.usuario;
    let respuesta;
    try {
      respuesta = await pedirJson(url + '/auth/v1/user',
        cabecerasSupabase(anon, token));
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
  if (env.ADMIN_PASSWORD) return comparacionSegura(recibida, String(env.ADMIN_PASSWORD));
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
    env.SUPABASE_URL && clavePublicaSupabase(env) &&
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
  const duracion = mantener ? 7 * 24 * 60 * 60 : 12 * 60 * 60;
  const carga = {
    tipo: 'admin',
    rol: 'administrador',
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
    if (!carga || carga.tipo !== 'admin' || (carga.rol && carga.rol !== 'administrador') || !carga.usuario) return null;
    if (!Number.isFinite(carga.exp) || carga.exp <= Math.floor(Date.now() / 1000)) return null;
    return { usuario: String(carga.usuario), rol: 'administrador', expiraEn: new Date(carga.exp * 1000).toISOString() };
  } catch (e) {
    return null;
  }
}

/* Segundo factor del admin (TOTP, el codigo de 6 digitos de la app
   autenticadora). Solo se exige si ADMIN_TOTP_SECRET esta puesto en el
   servidor; sin esa variable el acceso queda exactamente como estaba. */
function decodificarBase32(textoValor) {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const limpio = String(textoValor || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let valor = 0; const bytes = [];
  for (const c of limpio) {
    valor = (valor << 5) | alfabeto.indexOf(c); bits += 5;
    if (bits >= 8) { bytes.push((valor >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}
function codigoTotpValido(env, codigo) {
  const secreto = String((env && env.ADMIN_TOTP_SECRET) || '').trim();
  if (!secreto) return true;
  const escrito = String(codigo || '').replace(/\D/g, '');
  if (escrito.length !== 6) return false;
  const llave = decodificarBase32(secreto);
  if (!llave.length) return false;
  const paso = Math.floor(Date.now() / 30000);
  for (let d = -1; d <= 1; d += 1) {
    const contador = Buffer.alloc(8);
    contador.writeBigUInt64BE(BigInt(paso + d));
    const firma = crypto.createHmac('sha1', llave).update(contador).digest();
    const desplazamiento = firma[firma.length - 1] & 15;
    const numero = ((firma[desplazamiento] & 127) << 24) |
      (firma[desplazamiento + 1] << 16) | (firma[desplazamiento + 2] << 8) |
      firma[desplazamiento + 3];
    const esperado = String(numero % 1000000).padStart(6, '0');
    if (comparacionSegura(escrito, esperado)) return true;
  }
  return false;
}

async function loginAdminSupabase(env, usuario, contrasena) {
  const correo = String(usuario || '').trim().toLowerCase();
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = clavePublicaSupabase(env);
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
  const origen = respuesta.datos && respuesta.datos.user &&
    respuesta.datos.user.app_metadata && respuesta.datos.user.app_metadata.vigia_origen;
  return respuesta.status === 200 && !!respuesta.datos &&
    !!respuesta.datos.access_token && correoRespuesta === correo &&
    origen !== 'registro-publico';
}

async function recuperarAdminSupabase(env, usuario) {
  const correo = String(usuario || '').trim().toLowerCase();
  const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anon = clavePublicaSupabase(env);
  if (!correo.includes('@') || !url || !anon || !correosAdmin(env).includes(correo)) return false;
  try {
    await pedirJson(url + '/auth/v1/recover', { apikey: anon }, {
      method: 'POST', body: { email: correo }
    });
  } catch (e) { /* la respuesta al usuario es generica */ }
  return true;
}

/* -------------------------------- servidor -------------------------------- */
function leerCuerpo(req, limite) {
  const tope = limite || LIMITE_CUERPO;
  return new Promise((resolve, reject) => {
    let total = 0;
    const partes = [];
    req.on('data', (c) => {
      total += c.length;
      if (total > tope) { reject(new ErrorHttp(413, 'El envio es demasiado grande.')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(partes).toString('utf8')));
    req.on('error', reject);
  });
}

async function leerJson(req, limite) {
  const crudo = await leerCuerpo(req, limite);
  if (!crudo.trim()) return {};
  let datos;
  try { datos = JSON.parse(crudo); }
  catch (e) { throw new ErrorHttp(400, 'El cuerpo no es JSON valido.'); }
  if (!esObjeto(datos)) throw new ErrorHttp(400, 'El cuerpo debe ser un objeto JSON.');
  return datos;
}

/* ===== Motores utiles de VIGIA =====
   Java calcula el presupuesto, C++ la cubicacion de hormigon y
   Python los ensayos de rotura. Node solo les pasa JSON por la
   entrada estandar y devuelve su JSON; sin claves ni datos guardados. */
const RUTA_MOTOR_JAVA = path.join(__dirname, '01-Java', 'MotorPresupuesto.java');
const RUTA_MOTOR_CPP = path.join(__dirname, '02-Cpp', 'motor-vigia');
const RUTA_MOTOR_PYTHON = path.join(__dirname, '03-Python', 'motor_ensayos.py');

function ejecutarMotor(comando, argumentos, datos, nombre) {
  return new Promise((resolve, reject) => {
    const hijo = execFile(comando, argumentos,
      { timeout: 15000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error && !stdout) {
          reject(new ErrorHttp(503,
            'El motor ' + nombre + ' no esta disponible en este servidor.'));
          return;
        }
        try {
          const resultado = JSON.parse(String(stdout).trim());
          if (!resultado.ok) {
            reject(new ErrorHttp(400, resultado.error || 'Datos no validos.'));
            return;
          }
          resolve(resultado);
        } catch (e) {
          reject(new ErrorHttp(502,
            'El motor ' + nombre + ' devolvio una respuesta no valida.'));
        }
      });
    hijo.on('error', () => {});
    if (hijo.stdin) {
      hijo.stdin.on('error', () => {});
      hijo.stdin.end(JSON.stringify(datos || {}));
    }
  });
}


/* CSP de las paginas HTML: solo los dominios que la app ya usa (mapas,
   clima, fuentes y librerias). No cambia temas, funciones ni logica:
   bloquea scripts y conexiones hacia dominios ajenos. */
const CSP_VIGIA = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdnjs.cloudflare.com https://unpkg.com https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://unpkg.com https://cdn.jsdelivr.net",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com https://unpkg.com",
  "img-src 'self' data: blob: https://server.arcgisonline.com https://tiles.openfreemap.org https://*.tile.openstreetmap.org https://*.tile.opentopomap.org https://*.googleusercontent.com https://maps.gstatic.com https://www.google.com",
  "connect-src 'self' https://api.open-meteo.com https://air-quality-api.open-meteo.com https://tiles.openfreemap.org https://server.arcgisonline.com https://*.supabase.co",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'self' https://www.google.com https://www.paypal.com https://www.sandbox.paypal.com",
  "form-action 'self' https://www.paypal.com https://www.sandbox.paypal.com",
  "media-src 'self' data: blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'"
].join('; ');

function responder(res, status, datos, headers) {
  const esBinario = Buffer.isBuffer(datos);
  const esHtml = typeof datos === 'string' ||
    /text\/html/i.test(String((headers && headers['Content-Type']) || ''));
  const cuerpo = esBinario || typeof datos === 'string' ? datos : JSON.stringify(datos);
  const cabeceras = headers || {};
  const enviar = (contenido, extra) => {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, Object.assign({
      'Content-Type': esBinario ? ((headers && headers['Content-Type']) || 'application/octet-stream') : (typeof datos === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8'),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN',
      'Permissions-Policy': 'geolocation=(self), camera=(self), microphone=()',
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'X-Permitted-Cross-Domain-Policies': 'none'
    }, esHtml ? { 'Content-Security-Policy': CSP_VIGIA } : {},
    res.__esHttps ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}, cabeceras, extra || {}));
    res.end(contenido);
  };
  /* Estado y vista del cliente comprimidos sin bloquear el servidor:
     gzip asincrono; si falla o el cliente se fue, sale sin comprimir. */
  if (!esBinario && res.__aceptaGzip && cuerpo.length > 2048 && !cabeceras['Content-Encoding']) {
    zlib.gzip(Buffer.from(cuerpo, 'utf8'), { level: 6 }, (error, comprimido) => {
      if (error || !comprimido) return enviar(cuerpo);
      return enviar(comprimido, { 'Content-Encoding': 'gzip', 'Vary': 'Accept-Encoding' });
    });
    return res;
  }
  enviar(cuerpo);
  return res;
}

function aplicarCors(req, res, env) {
  const origen = req.headers.origin;
  if (!origen) return;
  /* Cerrado por defecto: la app servida por este mismo backend no necesita
     CORS. Solo pasan los origenes de CORS_ORIGINS y el desarrollo local. */
  const permitidos = String(env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const esLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen);
    /* App nativa Android/Apple (Capacitor): origenes fijos del WebView. */
    const esNativo = origen === 'capacitor://localhost' || origen === 'https://localhost';
  if (permitidos.includes(origen) || esLocal || esNativo) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Vigia-Version, X-Vigia-App, X-Vigia-Base, X-Vigia-Reduccion, X-Vigia-Dispositivo, X-Vigia-Usuario, X-Vigia-Nombre, X-Vigia-Borrado-Total, X-Admin-Key, X-Admin-Session');
    res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, POST, DELETE, OPTIONS');
  }
}

const cacheHtml = {};
const cacheLeerHtml = {};
function leerHtml(ruta) {
  const stat = fs.statSync(ruta);
  const enCache = cacheLeerHtml[ruta];
  if (enCache && enCache.mtime === stat.mtimeMs) return enCache.html;
  const html = fs.readFileSync(ruta, 'utf8');
  cacheLeerHtml[ruta] = { mtime: stat.mtimeMs, html };
  return html;
}
/* Version servida de la app publica: sale del mismo VERSION_APP que ve
   el cliente. Asi /api/version avisa la actualizacion real de Render. */
function versionAppServida() {
  try {
    const m = leerHtml(RUTA_PUBLICA).match(/VERSION_APP='([0-9]+(?:\.[0-9]+[a-z]*)+)'/i);
    return m ? m[1] : VERSION;
  } catch (e) { return VERSION; }
}
/* Que se actualizo: la nota de la version servida, para que el aviso
   de actualizacion se lo diga al usuario antes de actualizar. */
function versionAdminServida() {
  try {
    const m = leerHtml(RUTA_PRIVADA).match(/VERSION_ADMIN\s*=\s*'([0-9]+(?:\.[0-9]+[a-z]*)+)'/i);
    return m ? m[1] : VERSION;
  } catch (e) { return VERSION; }
}
function novedadesAppServida() {
  try {
    const m = leerHtml(RUTA_PUBLICA).match(/NOTA_VERSION='([^']*)'/);
    return m ? m[1].slice(0, 600) : '';
  } catch (e) { return ''; }
}
const cacheArchivos = {};
function leerArchivoCache(ruta) {
  const stat = fs.statSync(ruta);
  const enCache = cacheArchivos[ruta];
  if (enCache && enCache.mtime === stat.mtimeMs) return enCache.buffer;
  const buffer = fs.readFileSync(ruta);
  cacheArchivos[ruta] = { mtime: stat.mtimeMs, buffer };
  return buffer;
}
/* HTML comprimido y con ETag: la app pesa mas de 2 MB; sin esto cada
   visita la descargaba entera sin comprimir y se sentia frizada.
   Con gzip baja a una fraccion y si no cambio, responde 304. */
function servirHtml(req, res, ruta, transformar) {
  const stat = fs.statSync(ruta);
  const clave = ruta + (transformar ? '|privada' : '');
  let enCache = cacheHtml[clave];
  if (!enCache || enCache.mtime !== stat.mtimeMs || !enCache.buffer || !enCache.gzip) {
    let html = fs.readFileSync(ruta, 'utf8');
    if (transformar) html = transformar(html);
    const buffer = Buffer.from(html, 'utf8');
    enCache = {
      mtime: stat.mtimeMs, html, buffer,
      gzip: zlib.gzipSync(buffer, { level: 6 }),
      etag: '"' + crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20) + '"'
    };
    cacheHtml[clave] = enCache;
  }
  const cabeceras = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'ETag': enCache.etag, 'Vary': 'Accept-Encoding'
  };
  if (String(req.headers['if-none-match'] || '') === enCache.etag) {
    res.writeHead(304, cabeceras);
    return res.end();
  }
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    return responder(res, 200, enCache.gzip,
      Object.assign({}, cabeceras, { 'Content-Encoding': 'gzip' }));
  }
  return responder(res, 200, enCache.html, cabeceras);
}


/* ------------------------- cobro PayPal (alquiler) ------------------------- */
const PLANES_ALQUILER = [
  { id: 'basico', nombre: 'Básica', gratis: true,
    limites: { obras: 3, fotos: 100, extras: false },
    descripcion: 'Gratis: 3 obras, 100 fotos, bitácora, GPS e informe diario PDF.' },
  { id: 'profesional', nombre: 'Profesional',
    limites: { obras: 7, fotos: 2000, extras: true },
    descripcion: '7 obras, 2,000 fotos, funciones extras, cronograma y exportación CSV.' },
  { id: 'empresa', nombre: 'Empresarial',
    limites: { obras: 9999, fotos: 20000, extras: true },
    descripcion: 'Obras ilimitadas y todas las funciones: 20,000 fotos y adjuntos, cronograma, CSV y Excel.' }
];
function limitesPlan(nivel) {
  const plan = PLANES_ALQUILER.find((x) => x.id === nivel) || PLANES_ALQUILER[0];
  return Object.assign({}, plan.limites);
}
function contarUsoEstado(estado) {
  const obras = Array.isArray(estado && estado.obras) ? estado.obras : [];
  let fotos = 0;
  for (const obra of obras) {
    if (!esObjeto(obra)) continue;
    fotos += (Array.isArray(obra.fotos) ? obra.fotos : []).length;
    fotos += (Array.isArray(obra.incidencias) ? obra.incidencias : [])
      .filter((x) => esObjeto(x) && esObjeto(x.foto)).length;
    fotos += (Array.isArray(obra.evidencias) ? obra.evidencias : [])
      .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
    fotos += (Array.isArray(obra.seguridad) ? obra.seguridad : [])
      .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
  }
  fotos += (Array.isArray(estado && estado.entradas) ? estado.entradas : [])
    .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
  return {
    obras: obras.filter((o) => esObjeto(o) && !o.archivada).length,
    fotos
  };
}

/* Conteo protegido (candado 2): obras totales (incluidas archivadas),
   entradas, lugares y fotos/adjuntos. Si el estado nuevo trae menos que
   el guardado, es una reduccion y solo pasa confirmada desde la app
   (borrado hecho por el usuario) o con borrado total confirmado. */
function conteoProtegido(estado) {
  const obras = Array.isArray(estado && estado.obras) ? estado.obras : [];
  let fotos = 0;
  for (const obra of obras) {
    if (!esObjeto(obra)) continue;
    fotos += (Array.isArray(obra.fotos) ? obra.fotos : []).length;
    fotos += (Array.isArray(obra.incidencias) ? obra.incidencias : [])
      .filter((x) => esObjeto(x) && esObjeto(x.foto)).length;
    fotos += (Array.isArray(obra.evidencias) ? obra.evidencias : [])
      .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
    fotos += (Array.isArray(obra.seguridad) ? obra.seguridad : [])
      .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
  }
  fotos += (Array.isArray(estado && estado.entradas) ? estado.entradas : [])
    .filter((x) => esObjeto(x) && esObjeto(x.adjunto)).length;
  return {
    obras: obras.length,
    entradas: Array.isArray(estado && estado.entradas) ? estado.entradas.length : 0,
    lugares: Array.isArray(estado && estado.lugares) ? estado.lugares.length : 0,
    fotos
  };
}
function reduccionProtegida(antes, despues) {
  return ['obras', 'entradas', 'lugares', 'fotos']
    .some((k) => (despues[k] || 0) < (antes[k] || 0));
}
const MAX_HISTORIAL_ESTADO = 20;
function mensajeLimite(acceso, uso) {
  const lim = acceso.limites;
  if (uso.obras > lim.obras) {
    return 'Tu versión ' + acceso.plan + ' permite ' + lim.obras +
      ' obras activas. Paga Profesional o Empresarial en Ajustes > Planes y pagos para crear más obras.';
  }
  return 'Tu versión ' + acceso.plan + ' permite ' + lim.fotos +
    ' fotos y adjuntos. Paga Profesional o Empresarial en Ajustes > Planes y pagos para subir más fotos y usar las funciones extras.';
}
function configCobroDefecto() {
  return {
    id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox',
    moneda: 'USD', monedaOferta: 'DOP', tasasOferta: { USD: 60.85, EUR: 65.6 },
    correoReceptor: '', bancos: [],
    linkTarjeta: { profesional: '', empresa: '' },
    planes: {
      basico: { precio: 0, precioVisibleRD: 0, dias: 30 },
      profesional: { precio: 25, precioVisibleRD: 1500, dias: 30 },
      empresa: { precio: 50, precioVisibleRD: 3000, dias: 30 }
    }
  };
}
function normalizarBancos(valor) {
  if (!Array.isArray(valor)) return [];
  return valor.slice(0, 6).map((b, i) => ({
    id: texto(b && b.id, 40).trim() || ('banco-' + (i + 1)),
    banco: texto(b && b.banco, 80).trim(),
    tipo: texto(b && b.tipo, 40).trim() || 'Ahorros',
    numero: texto(b && b.numero, 40).trim(),
    titular: texto(b && b.titular, 120).trim(),
    documento: texto(b && b.documento, 40).trim()
  })).filter((b) => b.banco && b.numero);
}
function enlaceSeguroCobro(valor) {
  try {
    const u = new URL(texto(valor, 600).trim());
    return u.protocol === 'https:' ? u.toString() : '';
  } catch (e) { return ''; }
}
function normalizarConfigCobro(valor) {
  const base = configCobroDefecto();
  const v = esObjeto(valor) ? valor : {};
  const planes = esObjeto(v.planes) ? v.planes : {};
  for (const plan of PLANES_ALQUILER) {
    const p = esObjeto(planes[plan.id]) ? planes[plan.id] : {};
    const defecto = base.planes[plan.id];
    const precioGuardado = Math.max(0, Math.round(numero(p.precio, 0) * 100) / 100);
    const visibleGuardado = Math.max(0, Math.round(numero(p.precioVisibleRD, 0) * 100) / 100);
    /* Precio en cero = todavia sin poner: se usa el precio del plan
       (Profesional RD$1,500 / USD 25, Empresarial RD$3,000 / USD 50).
       Un precio mayor que cero puesto en el panel privado manda. */
    base.planes[plan.id] = {
      precio: precioGuardado > 0 ? precioGuardado : defecto.precio,
      precioVisibleRD: visibleGuardado > 0 ? visibleGuardado : defecto.precioVisibleRD,
      dias: Math.max(1, Math.min(3650, Math.round(numero(p.dias, 30)) || 30))
    };
  }
  const enlaces = esObjeto(v.linkTarjeta) ? v.linkTarjeta : {};
  base.linkTarjeta = {
    profesional: enlaceSeguroCobro(enlaces.profesional),
    empresa: enlaceSeguroCobro(enlaces.empresa)
  };
  base.activo = v.activo !== false;
  base.modo = String(v.modo || '').toLowerCase() === 'live' ? 'live' : 'sandbox';
  base.moneda = ['USD', 'EUR'].includes(String(v.moneda || '').toUpperCase())
    ? String(v.moneda).toUpperCase() : 'USD';
  /* Moneda de la oferta elegida con el boton del admin: DOP area
     dominicana, USD area americana, EUR. La tasa la guarda el admin. */
  base.monedaOferta = ['DOP', 'USD', 'EUR'].includes(String(v.monedaOferta || '').toUpperCase())
    ? String(v.monedaOferta).toUpperCase() : 'DOP';
  const tasas = esObjeto(v.tasasOferta) ? v.tasasOferta : {};
  base.tasasOferta = {
    USD: numero(tasas.USD, 0) > 1 && numero(tasas.USD, 0) < 1000 ? numero(tasas.USD, 0) : 60.85,
    EUR: numero(tasas.EUR, 0) > 1 && numero(tasas.EUR, 0) < 1000 ? numero(tasas.EUR, 0) : 65.6
  };
  base.correoReceptor = texto(v.correoReceptor, 200).trim();
  /* Seguridad: las cuentas bancarias nunca se guardan ni se muestran en la app publica. */
  base.bancos = [];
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
    monedaOferta: config.monedaOferta || 'DOP',
    tasasOferta: config.tasasOferta || { USD: 60.85, EUR: 65.6 },
    paypalConfigurado: paypalConfigurado(env),
    correoPayPal: config.correoReceptor || '',
    linkTarjeta: config.linkTarjeta || { profesional: '', empresa: '' },
    bancos: [],
    transferenciaActiva: false,
    clientId: paypalConfigurado(env) ? String(env.PAYPAL_CLIENT_ID).trim() : '',
    planes: PLANES_ALQUILER.map((plan) => ({
      id: plan.id, nombre: plan.nombre, gratis: !!plan.gratis,
      limites: plan.limites, descripcion: plan.descripcion,
      precio: plan.gratis ? 0 : config.planes[plan.id].precio,
      precioVisibleRD: plan.gratis ? 0 : config.planes[plan.id].precioVisibleRD,
      dias: plan.gratis ? 0 : config.planes[plan.id].dias
    }))
  };
}

async function activarAlquilerPagado(almacen, pago, usuario, proveedor, ordenId) {
  const previoCliente = await almacen.getRecord('nexgile_clients', pago.clienteId);
  const clientePrevio = previoCliente ? previoCliente.value : {};
  /* Idempotente: reintentar el mismo pago ya activado no suma dias otra
     vez; y si el pago quedo Completado pero la activacion fallo antes,
     el reintento entra aqui y activa sin cobrar de nuevo. */
  if (clientePrevio.ultimoPago && String(clientePrevio.ultimoPago.id) === String(pago.id) &&
      clientePrevio.expiry) {
    return String(clientePrevio.expiry).slice(0, 10);
  }
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const vencimientoPrevio = clientePrevio.expiry
    ? new Date(clientePrevio.expiry + 'T00:00:00') : null;
  const baseFecha = vencimientoPrevio && vencimientoPrevio > hoy ? vencimientoPrevio : hoy;
  const nuevoVencimiento = new Date(baseFecha.getTime() + numero(pago.dias, 30) * 86400000)
    .toISOString().slice(0, 10);
  const cliente = Object.assign({}, clientePrevio, {
    id: pago.clienteId,
    name: clientePrevio.name || texto((usuario && (usuario.nombre || usuario.email)) ||
      pago.nombre || pago.email, 160),
    email: clientePrevio.email || texto((usuario && usuario.email) || pago.email, 200),
    plan: pago.plan, status: 'Activo',
    start: clientePrevio.start || hoy.toISOString().slice(0, 10),
    expiry: nuevoVencimiento,
    prueba: clientePrevio.prueba
      ? Object.assign({}, clientePrevio.prueba, { terminada: true }) : undefined,
    ultimoPago: {
      id: pago.id, proveedor: proveedor || pago.proveedor || 'PayPal',
      monto: pago.monto, moneda: pago.moneda,
      fecha: pago.completadoEn || ahora(),
      ordenId: ordenId || (clientePrevio.ultimoPago && clientePrevio.ultimoPago.ordenId) || undefined
    }
  });
  await almacen.upsertRecord('nexgile_clients', pago.clienteId, cliente, 'publica');
  return nuevoVencimiento;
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
  const fotosCrudas = almacen.listFotos ? await almacen.listFotos() : [];
  /* Si el binario vive en Storage, el respaldo guarda solo la ficha:
     cargar todos los binarios en memoria tumbaba el servidor. */
  const fotos = fotosCrudas.map((f) => (f && f.storagePath
    ? Object.assign({}, f, { datos: '', buffer: undefined }) : f));
  return {
    datos: {
      formato: 'vigia-respaldo-1', creadoEn: ahora(),
      estados, records, acciones, fotos
    },
    resumen: {
      estados: estados.length, registros: total,
      colecciones: colecciones.length, acciones: acciones.length,
      fotos: fotos.length
    }
  };
}
let respaldoEnCurso = false;
async function crearRespaldo(almacen, origen) {
  if (respaldoEnCurso) throw new ErrorHttp(409, 'Ya hay un respaldo en curso.');
  respaldoEnCurso = true;
  try {
  const { datos, resumen } = await datosRespaldo(almacen);
  const comprimido = (await new Promise((resolve, reject) => {
    zlib.gzip(Buffer.from(JSON.stringify(datos), 'utf8'), { level: 6 },
      (error, buffer) => (error ? reject(error) : resolve(buffer)));
  })).toString('base64');
  const id = 'RESP-' + ahora().replace(/[-:T]/g, '').slice(0, 14) + '-' +
    crypto.randomUUID().slice(0, 6).toUpperCase();
  resumen.bytesComprimidos = Buffer.byteLength(comprimido);
  await almacen.upsertRecord('nexgile_respaldos', id, {
    id, creadoEn: datos.creadoEn, origen: origen || 'automatico',
    resumen, datosGzipBase64: comprimido
  }, 'privada');
  /* Se guardan solo las ultimas 3 copias para no llenar la base. */
  const previos = await almacen.listRecords('nexgile_respaldos', 50, { sinDatosRespaldo: true });
  for (const extra of previos.slice(3)) {
    await almacen.deleteRecord('nexgile_respaldos', extra.id).catch(() => {});
  }
  return { id, creadoEn: datos.creadoEn, resumen };
  } finally { respaldoEnCurso = false; }
}
function programarRespaldos(almacen, env) {
  if (String(env.RESPALDO_AUTOMATICO || '').toLowerCase() === 'false') return;
  const revisar = async () => {
    try {
      const ultimos = await almacen.listRecords('nexgile_respaldos', 1, { sinDatosRespaldo: true });
      const ultimo = ultimos[0] && ultimos[0].value && ultimos[0].value.creadoEn;
      if (process.memoryUsage().rss > 700 * 1024 * 1024) return;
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


/* Buscador de calles del GPS. El autocompletado no puede ir contra el
   Nominatim publico (su politica lo prohibe y bloquea), por eso la
   busqueda sale por el backend hacia Photon, hecho para autocompletar,
   limitada a Republica Dominicana y con prioridad cerca del mapa. */
const cacheGps = new Map();
function consultarJsonHttps(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'VIGIA/' + VERSION }
    }, (res) => {
      let crudo = '';
      res.on('data', (c) => { crudo += c; if (crudo.length > 1024 * 1024) req.destroy(); });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new ErrorHttp(502, 'El buscador de calles no respondio.'));
          return;
        }
        try { resolve(JSON.parse(crudo)); }
        catch (e) { reject(new ErrorHttp(502, 'El buscador de calles no respondio.')); }
      });
    });
    req.setTimeout(7000, () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new ErrorHttp(502, 'El buscador de calles no respondio.')));
  });
}
function mapearLugarPhoton(f) {
  const p = (f && f.properties) || {};
  const coords = f && f.geometry && f.geometry.coordinates;
  if (!coords || coords.length < 2) return null;
  const calle = p.street || (p.type === 'street' ? p.name : '') || '';
  const sector = p.district || '';
  const ciudad = p.city || p.county || '';
  const direccion = [calle || p.name, sector, ciudad, p.state]
    .filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', ');
  return {
    lat: String(coords[1]), lon: String(coords[0]),
    display_name: direccion,
    address: {
      road: calle, house_number: p.housenumber || '',
      neighbourhood: sector, city: ciudad, state: p.state || ''
    }
  };
}
function mapearResultadosPhoton(datos) {
  const vistos = new Set();
  const salida = [];
  for (const f of ((datos && datos.features) || [])) {
    const lugar = mapearLugarPhoton(f);
    if (!lugar || !lugar.display_name) continue;
    const llave = lugar.display_name.toLowerCase() + '|' +
      Number(lugar.lat).toFixed(3) + '|' + Number(lugar.lon).toFixed(3);
    if (vistos.has(llave)) continue;
    vistos.add(llave);
    salida.push(lugar);
    if (salida.length >= 6) break;
  }
  return salida;
}
async function buscarCallesGps(q, lat, lon) {
  const centroLat = Number.isFinite(lat) ? lat : 18.7357;
  const centroLon = Number.isFinite(lon) ? lon : -70.1627;
  const llave = q.toLowerCase() + '|' + centroLat.toFixed(2) + '|' + centroLon.toFixed(2);
  const guardado = cacheGps.get(llave);
  if (guardado && Date.now() - guardado.t < 10 * 60 * 1000) return guardado.lista;
  const url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q) +
    '&limit=10&bbox=-74.51,17.36,-68.32,19.98' +
    '&lat=' + encodeURIComponent(centroLat) + '&lon=' + encodeURIComponent(centroLon);
  const lista = mapearResultadosPhoton(await consultarJsonHttps(url));
  if (cacheGps.size > 300) cacheGps.clear();
  cacheGps.set(llave, { t: Date.now(), lista });
  return lista;
}
async function direccionGps(lat, lon) {
  const url = 'https://photon.komoot.io/reverse?lat=' + encodeURIComponent(lat) +
    '&lon=' + encodeURIComponent(lon);
  const datos = await consultarJsonHttps(url);
  const lugar = mapearResultadosPhoton(datos)[0];
  return lugar || { display_name: '', address: {} };
}


/* ---------- enlace de solo lectura para el cliente de una obra ---------- */
function escaparHtml(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
function fechaCliente(v) {
  const d = new Date(v);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('es-DO', { day: 'numeric', month: 'long', year: 'numeric' });
}
function fechaHoraCliente(v) {
  const d = new Date(v);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleString('es-DO', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
/* ---------------- Portal del cliente + IA viva del ecosistema ----------------
   El cliente ve su obra, fotos, bitacora, documentos, cronograma y los
   indicadores de dinero que el ingeniero va agregando (presupuesto,
   gastos por partida y por empleado, valuaciones), para que sus
   graficas se actualicen solas en cada refresco.
   La IA viva lee esos mismos datos reales, entiende el clima en vivo
   (Open-Meteo, como ya hace la app publica) y aclara puntos: que significa
   cada dato, que riesgo trae y que sigue. No inventa: si un dato no esta,
   lo dice. Solo lectura: la IA nunca modifica la obra. */
function slugCliente(v) {
  return texto(v, 90).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}
/* Nombre corto del cliente en el link: dos palabras, ej. juan-perez. */
function slugCortoCliente(v) {
  return slugCliente(texto(v, 90).split(/\s+/).slice(0, 2).join(' '))
    .slice(0, 24).replace(/-+$/g, '');
}
/* Obras que un enlace puede ver. Link de cliente: solo las obras
   asignadas a ese cliente. Link automatico: solo obras sin cliente
   asignado, para no mostrar obras de un cliente a otro. */
function obrasPermitidasEnlace(enlace, obras) {
  if (!enlace) return [];
  if (enlace.obraId === 'cliente') {
    const slug = slugCliente(enlace.nombreCliente || '');
    return slug ? obras.filter((o) =>
      slugCliente(o.cliente || o.client || '') === slug) : [];
  }
  if (enlace.obraId === 'auto') {
    return obras.filter((o) => !texto(o.cliente || o.client || '', 120));
  }
  if (enlace.obraId === 'todas') return obras;
  return obras.filter((o) => String(o.id) === String(enlace.obraId));
}
function tokenDesdeSegmento(seg) {
  const s = texto(seg, 180);
  return s.includes('--') ? s.split('--').pop() : s;
}
function enlaceVigente(e) {
  /* 4.12.74UI: el link del cliente NO vence por tiempo. Dura
     mientras la obra avance; solo deja de abrir si el ingeniero lo
     revoca o archiva la obra. Los links ya creados con fecha corta
     (24 horas, 7 o 30 dias) vuelven a abrir sin reenviarlos. */
  return !!e && !e.revocado;
}
function listaCliente(v) { return Array.isArray(v) ? v.filter(esObjeto) : []; }
function campoCliente(x, nombres) {
  for (const n of nombres) {
    if (x && x[n] != null && String(x[n]).trim() !== '') return texto(x[n], 600);
  }
  return '';
}
function adjuntoClienteUrl(a, token) {
  const u = typeof a === 'string' ? a : ((a && (a.url || a.datos || a.src)) || '');
  return /^\/api\/(fotos|archivos)\/f[a-f0-9]{36}$/.test(u)
    ? u + (token ? '?enlace=' + encodeURIComponent(token) : '') : '';
}
function esPdfCliente(a) {
  const nombre = campoCliente(a, ['nombre', 'titulo', 'name']);
  const mime = campoCliente(a, ['mime', 'tipo']);
  return /\.pdf$/i.test(nombre) || /pdf/i.test(mime);
}
function perfilDueno(estado) {
  const cuenta = esObjeto(estado && estado.cuenta) ? estado.cuenta : {};
  const ajustes = esObjeto(cuenta.ajustes) ? cuenta.ajustes : {};
  const usuario = esObjeto(ajustes.usuario) ? ajustes.usuario : {};
  return {
    nombre: texto(usuario.nombre, 120), cargo: texto(usuario.cargo, 80),
    empresa: texto(usuario.empresa, 120), telefono: texto(usuario.telefono, 40),
    tipoIa: texto(ajustes.tipoIa || 'completa', 30)
  };
}
function movimientosCliente(estado, obra) {
  const entradas = listaCliente(estado && estado.entradas)
    .filter((e) => String(e.obra) === String(obra.id));
  const movs = [];
  const agregar = (lista, tipo, icono, textoDe) => {
    listaCliente(lista).forEach((x) => movs.push({
      titulo: tipo, descripcion: textoDe(x), fecha: campoCliente(x, ['fecha', 'creadoEn']),
      icono
    }));
  };
  entradas.forEach((e) => movs.push({
    titulo: campoCliente(e, ['tipo', 'clase']) || 'Bitácora',
    descripcion: campoCliente(e, ['act', 'detalle', 'texto']),
    fecha: campoCliente(e, ['fecha']), icono: '✓'
  }));
  agregar(obra.fotos, 'Fotografía compartida', '▧',
    (f) => campoCliente(f, ['descripcion', 'nombre', 'ubicacion']));
  agregar(obra.evidencias, 'Evidencia', '▤',
    (x) => campoCliente(x, ['descripcion', 'nombre', 'texto']));
  agregar(obra.seguridad, 'Seguridad', '⛑',
    (x) => campoCliente(x, ['descripcion', 'texto', 'actividad']));
  agregar(obra.ensayos, 'Ensayo', '▦', (x) => {
    const base = campoCliente(x, ['tipo', 'muestra']);
    const res = x.cumple === true ? 'Cumple' : (x.cumple === false ? 'No cumple' : '');
    return [base, res].filter(Boolean).join(' · ');
  });
  agregar(obra.incidencias, 'Incidencia', '!',
    (x) => campoCliente(x, ['descripcion', 'texto', 'titulo']));
  agregar(obra.visitas, 'Visita', '◎',
    (x) => campoCliente(x, ['descripcion', 'texto', 'visitante']));
  return movs.filter((m) => m.descripcion || m.fecha)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 30);
}
/* Ayuda del area cliente: SOLO lo que el admin configura en el panel
   privado (Ajustes > Ayuda del area cliente). Si esta vacio, el portal
   no muestra correo ni telefono de nadie. */
function normalizarAyudaCliente(valor) {
  const v = esObjeto(valor) ? valor : {};
  const correo = texto(v.correo, 160).trim().toLowerCase();
  const whatsapp = texto(v.whatsapp, 40).replace(/\D/g, '');
  return {
    correo: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ? correo : '',
    whatsapp: whatsapp.length >= 7 ? whatsapp : '',
    texto: texto(v.texto, 300).trim()
  };
}
async function leerConfigAyuda(almacen) {
  const registro = await almacen.getRecord('nexgile_ayuda_cliente', 'main')
    .catch(() => null);
  return normalizarAyudaCliente(registro ? registro.value : null);
}
function avanceDeObra(obra) {
  const directo = Math.max(0, Math.min(100, numero(obra && obra.avance, 0)));
  if (directo > 0) return Math.round(directo);
  const etapas = listaCliente(obra && obra.vencimientos)
    .map((v) => numero(v && v.avance, 0))
    .filter((n) => Number.isFinite(n));
  if (!etapas.length) return 0;
  const promedio = etapas.reduce((a, b) => a + Math.max(0, Math.min(100, b)), 0) / etapas.length;
  return Math.round(Math.max(0, Math.min(100, promedio)));
}
/* Indicadores tipo Power BI del cliente: salen de los valores que el
   ingeniero agrega en VIGIA (presupuesto por partida, gastos de cada
   partida, gastos por empleados y valuaciones). Sin valores, todo en
   cero y el cliente lo dice, no se inventa nada. */
function indicadoresCliente(obra) {
  const partidas = listaCliente(obra.presupuesto);
  const gastosEmpleados = listaCliente(obra.gastosEmpleados);
  const valuaciones = listaCliente(obra.valuaciones);
  const monto = (v) => Math.max(0, numero(v, 0));
  const porPartida = partidas.map((p) => ({
    nombre: campoCliente(p, ['nombre', 'titulo', 'partida']) || 'Partida',
    presupuesto: monto(p.presupuesto),
    gastado: listaCliente(p.gastos).reduce((t, g) => t + monto(g.monto), 0)
  })).filter((p) => p.presupuesto > 0 || p.gastado > 0);
  const presupuestoPartidas = porPartida.reduce((t, p) => t + p.presupuesto, 0);
  const presupuesto = monto(obra.monto) || presupuestoPartidas;
  const gastadoPartidas = porPartida.reduce((t, p) => t + p.gastado, 0);
  const gastadoEmpleados = gastosEmpleados.reduce((t, g) => t + monto(g.monto), 0);
  const conceptos = {};
  gastosEmpleados.forEach((g) => {
    const c = campoCliente(g, ['concepto']) || 'Otro';
    conceptos[c] = (conceptos[c] || 0) + monto(g.monto);
  });
  const meses = {};
  const sumarMes = (fecha, valor) => {
    const f = texto(fecha, 30).slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(f) && valor > 0) meses[f] = (meses[f] || 0) + valor;
  };
  partidas.forEach((p) => listaCliente(p.gastos)
    .forEach((g) => sumarMes(g.fecha || g.fechaGasto, monto(g.monto))));
  gastosEmpleados.forEach((g) => sumarMes(g.fechaGasto || g.fecha, monto(g.monto)));
  return {
    presupuesto,
    gastado: gastadoPartidas + gastadoEmpleados,
    gastadoPartidas, gastadoEmpleados,
    valuado: valuaciones.reduce((t, v) => t + monto(v.monto), 0),
    porPartida: porPartida.slice(0, 12),
    porConcepto: Object.entries(conceptos)
      .map(([nombre, valor]) => ({ nombre, valor }))
      .sort((a, b) => b.valor - a.valor).slice(0, 8),
    porMes: Object.entries(meses).sort()
      .map(([mes, valor]) => ({ mes, valor })).slice(-8)
  };
}
/* Gastos reales de la obra en lista plana para el portal: salen de
   las partidas del presupuesto y de los gastos por empleados que el
   ingeniero agrega en VIGIA. Alimentan la dona por categoria y las
   barras semanales del cliente. Sin gastos, lista vacia. */
function gastosCliente(obra) {
  const gastos = [];
  listaCliente(obra && obra.presupuesto).forEach((p) => {
    const categoria = campoCliente(p, ['nombre', 'titulo', 'partida']) || 'Partida';
    listaCliente(p.gastos).forEach((g) => {
      const monto = Math.max(0, numero(g.monto, 0));
      if (monto > 0) gastos.push({
        categoria,
        concepto: campoCliente(g, ['concepto', 'descripcion', 'nombre']),
        monto, fecha: texto(g.fecha || g.fechaGasto, 30)
      });
    });
  });
  listaCliente(obra && obra.gastosEmpleados).forEach((g) => {
    const monto = Math.max(0, numero(g.monto, 0));
    if (monto > 0) gastos.push({
      categoria: campoCliente(g, ['concepto']) || 'Personal',
      concepto: campoCliente(g, ['empleado', 'nombre', 'descripcion']),
      monto, fecha: texto(g.fechaGasto || g.fecha, 30)
    });
  });
  return gastos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
}
function datosPortalCliente(estado, obra, token, enlace, guardado, ayuda) {
  const perfil = perfilDueno(estado);
  const entradas = listaCliente(estado && estado.entradas)
    .filter((e) => String(e.obra) === String(obra.id))
    .sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
  const fotosObra = listaCliente(obra.fotos);
  const fotos = fotosObra.filter((f) => adjuntoClienteUrl(f, token) && !esPdfCliente(f))
    .map((f) => ({
      url: adjuntoClienteUrl(f, token),
      descripcion: campoCliente(f, ['descripcion', 'nombre', 'titulo']) || 'Fotografía de la obra',
      ubicacion: campoCliente(f, ['ubicacion']),
      fecha: campoCliente(f, ['fecha', 'creadoEn'])
    }));
  const documentos = [];
  const vistosDoc = new Set();
  const agregarDoc = (x, nombreDefecto) => {
    const url = adjuntoClienteUrl(x, token);
    const nombre = campoCliente(x, ['nombre', 'titulo', 'name']) || nombreDefecto;
    const clave = url + '|' + nombre;
    if (vistosDoc.has(clave)) return;
    vistosDoc.add(clave);
    documentos.push({
      nombre, url, tipo: esPdfCliente(x) || /\.pdf$/i.test(nombre) ? 'PDF' : 'DOC',
      fecha: campoCliente(x, ['fecha', 'creadoEn'])
    });
  };
  listaCliente(obra.planos).forEach((x) => agregarDoc(x, 'Plano del proyecto'));
  fotosObra.filter((f) => esPdfCliente(f) && adjuntoClienteUrl(f, token))
    .forEach((x) => agregarDoc(x, 'Documento del proyecto'));
  entradas.forEach((e) => {
    if (e.adjunto && esPdfCliente(e.adjunto)) agregarDoc(e.adjunto, 'Documento de bitácora');
  });
  const bitacora = entradas.map((e) => {
    const urlAdjunto = e.adjunto ? adjuntoClienteUrl(e.adjunto, token) : '';
    const esFoto = urlAdjunto && !esPdfCliente(e.adjunto);
    return {
      id: texto(e.id, 80),
      titulo: campoCliente(e, ['act', 'titulo']) || campoCliente(e, ['tipo', 'clase']) || 'Registro de bitácora',
      descripcion: campoCliente(e, ['detalle', 'descripcion', 'texto', 'accion', 'requerimiento']),
      observacion: campoCliente(e, ['observacion', 'observaciones', 'nota']),
      tipo: campoCliente(e, ['clase', 'tipo']),
      clima: campoCliente(e, ['clima']),
      responsable: campoCliente(e, ['resp', 'responsable']),
      estado: campoCliente(e, ['estado']),
      fecha: campoCliente(e, ['fecha']),
      fotos: esFoto ? [urlAdjunto] : []
    };
  });
  const hoy = hoyISO();
  let cronograma = listaCliente(obra.vencimientos).map((v, i) => {
    const fin = campoCliente(v, ['fecha', 'vence', 'vencimiento']);
    return {
      nombre: campoCliente(v, ['nombre', 'titulo', 'tipo']) || 'Etapa de obra',
      descripcion: campoCliente(v, ['descripcion', 'detalle']),
      inicio: campoCliente(v, ['inicio', 'fechaInicio']),
      fin, orden: i + 1,
      estado: numero(v.avance, 0) >= 100 ? 'Completada'
        : numero(v.avance, 0) > 0 ? 'En curso'
        : fin && fin.slice(0, 10) < hoy ? 'Retrasada' : 'Pendiente',
      avance: Math.max(0, Math.min(100, numero(v.avance, 0)))
    };
  });
  if (!cronograma.length && (obra.cronoInicio || obra.cronoEntrega)) {
    cronograma = [{
      nombre: 'Ejecución de la obra', descripcion: '',
      inicio: texto(obra.cronoInicio, 30), fin: texto(obra.cronoEntrega, 30),
      orden: 1, estado: 'En curso', avance: numero(obra.avance, 0)
    }];
  }
  const coords = parseCoords(obra);
  const avanceObra = avanceDeObra(obra);
  const inicios = cronograma.map((e) => e.inicio).filter(Boolean).sort();
  const fines = cronograma.map((e) => e.fin).filter(Boolean).sort();
  const etapaActualObj = cronograma.find((e) => e.avance > 0 && e.avance < 100) ||
    cronograma.find((e) => e.estado === 'En curso' || e.estado === 'Retrasada') ||
    cronograma.find((e) => e.estado !== 'Completada') || null;
  const proximaObj = etapaActualObj
    ? cronograma.find((e) => e.orden > etapaActualObj.orden && e.estado !== 'Completada')
    : null;
  const actualizado = (guardado && guardado.actualizadoEn) ||
    (bitacora[0] && bitacora[0].fecha) || (fotos[0] && fotos[0].fecha) || '';
  return {
    ok: true,
    cliente: { nombre: texto(enlace && enlace.nombreCliente, 120) },
    ingeniero: {
      nombre: perfil.nombre || texto(obra.resp, 120),
      cargo: perfil.cargo, empresa: perfil.empresa
    },
    ayuda: normalizarAyudaCliente(ayuda),
    obra: {
      id: texto(obra.id, 120), nombre: texto(obra.name, 200),
      codigo: texto(obra.code, 60), estado: texto(obra.estado || 'En ejecución', 80),
      descripcion: texto(obra.sub, 600),
      ubicacion: texto(obra.lugar || obra.direccion || obra.zone, 300),
      zona: texto(obra.zone, 160), responsable: texto(obra.resp, 120),
      avance: avanceObra,
      tipo_obra: texto(obra.tipo || obra.tipoObra || obra.categoria, 120),
      alcance: texto(obra.alcance || obra.alcancePublicado, 600),
      etapa_actual: texto(obra.etapa || obra.etapaActual ||
        (etapaActualObj && etapaActualObj.nombre) || '', 120),
      proxima_etapa: texto(obra.proximaEtapa ||
        (proximaObj && proximaObj.nombre) || '', 120),
      coords: coords ? coords.lat + ',' + coords.lng : texto(obra.coords, 80),
      fecha_inicio: texto(obra.cronoInicio || inicios[0] || '', 30),
      fecha_entrega: texto(obra.cronoEntrega || fines[fines.length - 1] || '', 30),
      lat: coords ? coords.lat : '', lng: coords ? coords.lng : '',
      foto_portada: fotos.length ? fotos[fotos.length - 1].url : '',
      actualizado_en: texto(actualizado, 60)
    },
    fotos, bitacora, documentos, cronograma,
    indicadores: indicadoresCliente(obra),
    finanzas: indicadoresCliente(obra),
    gastos: gastosCliente(obra),
    actualizaciones: movimientosCliente(estado, obra),
    enlace: { expiraEn: texto(enlace && enlace.expiraEn, 60), soloLectura: true,
      sinVencimiento: true },
    ia: { viva: perfil.tipoIa !== 'apagada', tipo: perfil.tipoIa }
  };
}
function presenciaPublica(p, ahoraMs) {
  const latido = new Date(p.ultimoLatido || p.creadoEn).getTime();
  const segundos = Number.isFinite(latido)
    ? Math.max(0, Math.round(((ahoraMs || Date.now()) - latido) / 1000)) : null;
  const enLinea = segundos !== null && segundos <= 90 && p.estado !== 'cerrado';
  return {
    id: texto(p.id, 80), usuarioId: texto(p.usuarioId, 120),
    obraId: texto(p.obraId, 120), estado: texto(p.estado || 'activo', 30),
    duenoSlug: texto(p.duenoSlug, 80), plataforma: texto(p.plataforma, 60),
    pantalla: texto(p.pantalla, 30), zonaHoraria: texto(p.zonaHoraria, 60),
    creadoEn: texto(p.creadoEn, 60), ultimoLatido: texto(p.ultimoLatido, 60),
    segundosDesdeLatido: segundos, enLinea
  };
}
function resumenPresencias(lista) {
  const ahoraMs = Date.now();
  const publicas = (Array.isArray(lista) ? lista : []).map((p) => presenciaPublica(p, ahoraMs));
  const enLinea = publicas.filter((p) => p.enLinea);
  return {
    total: publicas.length, enLinea: enLinea.length,
    usuariosEnLinea: [...new Set(enLinea.map((p) => p.usuarioId))].length,
    obrasVistasAhora: [...new Set(enLinea.map((p) => p.obraId).filter(Boolean))],
    presencias: publicas.slice(0, 100)
  };
}

/* Diagnostico de comunicacion para el panel admin: detecta problemas
   reales de conexion y los explica en claro, sin exponer llaves. */
function diagnosticoComunicacion(d) {
  const lista = [];
  const ok = (titulo, detalle) => lista.push({ nivel: 'ok', titulo, detalle });
  const aviso = (titulo, detalle) => lista.push({ nivel: 'aviso', titulo, detalle });
  const error = (titulo, detalle) => lista.push({ nivel: 'error', titulo, detalle });
  if (d.baseDatos === 'postgres') ok('Base de datos', 'PostgreSQL conectado: los datos viven en la nube.');
  else aviso('Base de datos', 'No esta en PostgreSQL (' + (d.baseDatos || 'sin dato') +
    '): revisa DATABASE_URL en Render, los datos pueden perderse al reiniciar.');
  if (!d.ultimaSync) aviso('App publica', 'Todavia no llega ningun proyecto desde la app publica.');
  else {
    const dias = Math.floor((Date.now() - new Date(d.ultimaSync).getTime()) / 86400000);
    if (isNaN(dias)) aviso('App publica', 'La ultima sincronizacion no tiene fecha valida.');
    else if (dias > 7) aviso('App publica', 'Ultima sincronizacion hace ' + dias +
      ' dias: puede que ningun ingeniero este usando la app o que no este sincronizando.');
    else ok('App publica', 'Sincronizando: ultima vez ' +
      (dias <= 0 ? 'hoy' : 'hace ' + dias + ' dia(s)') + '.');
  }
  if (d.anunciosActivos > 0) ok('Mensajes del admin', d.anunciosActivos +
    ' anuncio(s) activo(s) llegando a la app y al portal del cliente.');
  else aviso('Mensajes del admin', 'No hay anuncios activos: los clientes no estan recibiendo mensajes del admin.');
  if (d.presencia && d.presencia.enLinea > 0) ok('Portal del cliente',
    d.presencia.enLinea + ' cliente(s) viendo su portal ahora.');
  else ok('Portal del cliente', 'Sin clientes viendo el portal en este momento.');
  if (!d.supabaseConfigurado) error('Supabase', 'SUPABASE_URL o la llave publica no estan configuradas.');
  else ok('Supabase', 'Configurado.');
  if (!d.storageConfigurado) aviso('Fotos y documentos',
    'El almacenamiento de fotos no esta configurado: revisa SUPABASE_SERVICE_ROLE_KEY.');
  else ok('Fotos y documentos', 'Almacenamiento configurado.');
  if (!d.paypalConfigurado) aviso('Pagos', 'PayPal no esta configurado: los clientes no pueden pagar en linea.');
  else ok('Pagos', 'PayPal configurado.');
  return lista;
}

/* ---- Clima: la IA lo lee, lo interpreta y aclara que significa ---- */
const cacheClimaIa = new Map();
const cacheClimaIaEnCurso = new Map();
const CONDICION_CLIMA = {
  0: 'despejado', 1: 'mayormente despejado', 2: 'parcialmente nublado',
  3: 'nublado', 45: 'niebla', 48: 'niebla', 51: 'llovizna ligera',
  53: 'llovizna', 55: 'llovizna intensa', 56: 'llovizna helada',
  57: 'llovizna helada', 61: 'lluvia ligera', 63: 'lluvia',
  65: 'lluvia fuerte', 66: 'lluvia helada', 67: 'lluvia helada',
  71: 'nieve ligera', 73: 'nieve', 75: 'nieve fuerte', 77: 'granizo fino',
  80: 'chubascos ligeros', 81: 'chubascos', 82: 'chubascos violentos',
  85: 'chubascos de nieve', 86: 'chubascos de nieve',
  95: 'tormenta eléctrica', 96: 'tormenta con granizo', 99: 'tormenta con granizo'
};
function condicionClima(codigo) {
  return CONDICION_CLIMA[Number(codigo)] || 'condición variable';
}
function interpretarClimaIa(datos) {
  if (!esObjeto(datos) || !esObjeto(datos.current)) return null;
  const c = datos.current;
  const diario = esObjeto(datos.daily) ? datos.daily : {};
  const horario = esObjeto(datos.hourly) ? datos.hourly : {};
  const probs = Array.isArray(horario.precipitation_probability)
    ? horario.precipitation_probability : [];
  const tiempos = Array.isArray(horario.time) ? horario.time : [];
  let idx = tiempos.findIndex((t) => String(t).slice(0, 13) === String(c.time || '').slice(0, 13));
  if (idx < 0) idx = 0;
  const prob6h = probs.slice(idx, idx + 6).map((n) => numero(n, 0));
  const proximos = (Array.isArray(diario.time) ? diario.time : []).slice(0, 3).map((fecha, i) => ({
    fecha: texto(fecha, 20),
    condicion: condicionClima((diario.weather_code || [])[i]),
    codigo: numero((diario.weather_code || [])[i], -1),
    lluviaMm: numero((diario.precipitation_sum || [])[i], 0),
    probLluvia: numero((diario.precipitation_probability_max || [])[i], 0),
    rafagas: numero((diario.wind_gusts_10m_max || [])[i], 0),
    tempMax: numero((diario.temperature_2m_max || [])[i], 0)
  }));
  const actual = {
    hora: texto(c.time, 30), temperatura: numero(c.temperature_2m, 0),
    sensacion: numero(c.apparent_temperature, numero(c.temperature_2m, 0)),
    precipitacion: numero(c.precipitation, 0), codigo: numero(c.weather_code, -1),
    condicion: condicionClima(c.weather_code),
    viento: numero(c.wind_speed_10m, 0), rafagas: numero(c.wind_gusts_10m, 0),
    humedad: numero(c.relative_humidity_2m, 0)
  };
  const hoyClima = proximos[0] || { lluviaMm: 0, probLluvia: 0, rafagas: 0, codigo: -1 };
  const probMax6h = prob6h.length ? Math.max.apply(null, prob6h) : hoyClima.probLluvia;
  const tormenta = [95, 96, 99].includes(actual.codigo) || [95, 96, 99].includes(hoyClima.codigo);
  const lluviaFuerte = [65, 82].includes(actual.codigo) || hoyClima.lluviaMm >= 15;
  let riesgo = 'bajo';
  if (tormenta || lluviaFuerte || actual.rafagas >= 60 || hoyClima.rafagas >= 70 ||
      actual.sensacion >= 42) riesgo = 'alto';
  else if (probMax6h >= 50 || hoyClima.lluviaMm >= 5 || actual.rafagas >= 40 ||
      hoyClima.rafagas >= 50 || actual.sensacion >= 37 || actual.precipitacion > 0) {
    riesgo = 'medio';
  }
  const aclaraciones = [];
  if (probMax6h >= 30) {
    aclaraciones.push('Probabilidad de lluvia de ' + Math.round(probMax6h) +
      '% en las próximas horas no significa lluvia todo el día: significa que es ' +
      (probMax6h >= 70 ? 'muy probable' : 'posible') +
      ' que llueva en algún momento de ese tramo. Por eso se protege lo expuesto y se deja el vaciado para una ventana seca.');
  }
  if (actual.rafagas >= 35 || hoyClima.rafagas >= 45) {
    aclaraciones.push('Las ráfagas de ' + Math.round(Math.max(actual.rafagas, hoyClima.rafagas)) +
      ' km/h son el punto a cuidar: afectan grúa, andamios, formaletas y material suelto en altura, aunque el viento promedio se vea bajo.');
  }
  if (actual.sensacion >= 36) {
    aclaraciones.push('Sensación de ' + Math.round(actual.sensacion) +
      '°C: el calor baja el rendimiento del personal y acelera el fraguado; conviene agua, sombra por turnos y curado del concreto más seguido.');
  }
  if (tormenta) {
    aclaraciones.push('Tormenta eléctrica: el riesgo no es solo la lluvia, es el rayo. Trabajo en altura, grúa y estructuras metálicas se pausan hasta que pase.');
  }
  if (!aclaraciones.length) {
    aclaraciones.push('Clima sin señales de riesgo para la obra en este momento: ' +
      actual.condicion + ', ' + Math.round(actual.temperatura) + '°C y viento de ' +
      Math.round(actual.viento) + ' km/h.');
  }
  const recomendaciones = [];
  if (riesgo === 'alto') {
    recomendaciones.push('Proteger materiales y equipos, asegurar lo suelto y reprogramar vaciado, excavación o trabajo en altura.');
  } else if (riesgo === 'medio') {
    recomendaciones.push('Trabajar con plan B: lonas a mano, drenaje libre y revisar el cielo antes de vaciar o subir material.');
  } else {
    recomendaciones.push('Ventana buena para avanzar: aprovechar para vaciado, mampostería o terminaciones exteriores.');
  }
  return {
    fuente: 'Open-Meteo', actual, probLluvia6h: Math.round(probMax6h),
    hoy: hoyClima, proximos, riesgo, aclaraciones, recomendaciones,
    lectura: 'Ahora está ' + actual.condicion + ' con ' + Math.round(actual.temperatura) +
      '°C (sensación ' + Math.round(actual.sensacion) + '°C), viento ' +
      Math.round(actual.viento) + ' km/h y ráfagas de ' + Math.round(actual.rafagas) +
      ' km/h. Probabilidad de lluvia en las próximas 6 horas: ' + Math.round(probMax6h) +
      '%. Riesgo para la obra: ' + riesgo + '.'
  };
}
async function obtenerClimaIa(env, lat, lng) {
  const la = Number(lat), ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) {
    return null;
  }
  const clave = la.toFixed(3) + ',' + ln.toFixed(3);
  const guardado = cacheClimaIa.get(clave);
  if (guardado && Date.now() - guardado.en < 15 * 60000) return guardado.clima;
  /* Una sola llamada al clima por zona aunque pregunten varios a la vez. */
  if (cacheClimaIaEnCurso.has(clave)) return cacheClimaIaEnCurso.get(clave);
  const base = texto(env && env.CLIMA_API_URL, 300) || 'https://api.open-meteo.com/v1/forecast';
  const url = base + '?latitude=' + la + '&longitude=' + ln + '&timezone=auto' +
    '&current=temperature_2m,apparent_temperature,precipitation,weather_code,' +
    'wind_speed_10m,wind_gusts_10m,relative_humidity_2m' +
    '&hourly=precipitation_probability,precipitation' +
    '&daily=weather_code,temperature_2m_max,precipitation_sum,' +
    'precipitation_probability_max,wind_gusts_10m_max&forecast_days=3';
  const pedirClima = (async () => {
    try {
      const r = await pedirJson(url, { Accept: 'application/json' }, { timeout: 6000 });
      const clima = r && r.status >= 200 && r.status < 300 ? interpretarClimaIa(r.datos) : null;
      if (clima) {
        cacheClimaIa.set(clave, { en: Date.now(), clima });
        if (cacheClimaIa.size > 200) cacheClimaIa.delete(cacheClimaIa.keys().next().value);
      }
      return clima;
    } catch (e) {
      return guardado ? guardado.clima : null;
    } finally {
      cacheClimaIaEnCurso.delete(clave);
    }
  })();
  cacheClimaIaEnCurso.set(clave, pedirClima);
  return pedirClima;
}

/* ---- Analisis vivo de una obra: salud, alertas y aclaraciones ---- */
function diasEntre(a, b) {
  const da = new Date(String(a || '').slice(0, 10) + 'T00:00:00');
  const db = new Date(String(b || '').slice(0, 10) + 'T00:00:00');
  if (isNaN(da) || isNaN(db)) return null;
  return Math.round((db - da) / 86400000);
}
function analizarObraIa(estado, obra, clima, portalListo) {
  const hoy = hoyISO();
  /* Si el portal ya se armo, la IA lo reusa y no lo recalcula. */
  const portal = portalListo || datosPortalCliente(estado, obra, '', null, null);
  const avance = portal.obra.avance;
  const entrega = portal.obra.fecha_entrega;
  const inicio = portal.obra.fecha_inicio;
  const diasEntrega = entrega ? diasEntre(hoy, entrega) : null;
  const ultimaBitacora = portal.bitacora[0] ? portal.bitacora[0].fecha : '';
  const ultimaFoto = portal.fotos.length
    ? portal.fotos.map((f) => f.fecha).filter(Boolean).sort().pop() : '';
  const diasSinBitacora = ultimaBitacora ? diasEntre(ultimaBitacora, hoy) : null;
  const diasSinFoto = ultimaFoto ? diasEntre(ultimaFoto, hoy) : null;
  const alertas = [];
  const aclaraciones = [];
  let salud = 100;
  const alerta = (nivel, titulo, detalle, accion, resta) => {
    alertas.push({ nivel, titulo, detalle, accion });
    salud -= resta;
  };
  if (/cr[ií]tic/i.test(portal.obra.estado)) {
    alerta('alta', 'Obra en estado crítico', 'El estado registrado es ' + portal.obra.estado + '.',
      'Revisar la causa y dejarla anotada en bitácora.', 25);
  }
  if (diasEntrega !== null && diasEntrega < 0 && avance < 100) {
    alerta('alta', 'Entrega vencida',
      'La fecha de entrega era ' + entrega.slice(0, 10) + ' y el avance va en ' + avance + '%.',
      'Reprogramar la entrega o acelerar el frente que falta.', 25);
    aclaraciones.push('Entrega vencida no significa obra detenida: significa que el plazo registrado ya pasó. Lo que aclara el panorama es el avance (' +
      avance + '%) y la última actividad registrada.');
  } else if (diasEntrega !== null && diasEntrega <= 7 && avance < 85) {
    alerta('media', 'Entrega cercana',
      'Faltan ' + diasEntrega + ' día(s) para la entrega y el avance va en ' + avance + '%.',
      'Priorizar terminaciones y dejar evidencia diaria.', 12);
  }
  if (inicio && entrega && avance < 100) {
    const total = diasEntre(inicio, entrega);
    const pasado = diasEntre(inicio, hoy);
    if (total > 0 && pasado > 0) {
      const esperado = Math.min(100, Math.round(pasado / total * 100));
      if (esperado - avance >= 15) {
        alerta('media', 'Avance por debajo del tiempo',
          'Ha pasado cerca del ' + esperado + '% del plazo y el avance registrado es ' + avance + '%.',
          'Revisar si falta registrar avance o si hay un frente detenido.', 12);
        aclaraciones.push('Este punto compara tiempo contra avance: si el trabajo va bien pero no se registra, la IA lo lee como atraso. Registrar avance y bitácora aclara el dato.');
      }
    }
  }
  if (diasSinBitacora === null) {
    alerta('media', 'Sin bitácora todavía', 'No hay registros de bitácora compartidos.',
      'Registrar la primera actividad del día.', 10);
  } else if (diasSinBitacora >= 4 && avance < 100) {
    alerta('media', 'Bitácora sin actualizar',
      'El último registro fue hace ' + diasSinBitacora + ' día(s).',
      'Anotar lo trabajado aunque sea breve: eso mantiene vivo el enlace del cliente.', 10);
  }
  if (!portal.fotos.length) {
    alerta('baja', 'Sin fotos compartidas', 'El cliente todavía no ve fotografías.',
      'Subir fotos del frente actual.', 5);
  } else if (diasSinFoto !== null && diasSinFoto >= 8 && avance < 100) {
    alerta('baja', 'Fotos sin actualizar',
      'La foto más reciente es de hace ' + diasSinFoto + ' día(s).',
      'Subir una foto actual del avance.', 5);
  }
  const incidenciasAbiertas = listaCliente(obra.incidencias)
    .filter((x) => !/cerrad|resuelt/i.test(campoCliente(x, ['estado'])));
  if (incidenciasAbiertas.length) {
    alerta('media', 'Incidencias abiertas',
      incidenciasAbiertas.length + ' incidencia(s) sin cerrar.',
      'Cerrar o actualizar cada incidencia con su acción.', 10);
  }
  const ensayosMal = listaCliente(obra.ensayos).filter((x) => x.cumple === false);
  if (ensayosMal.length) {
    alerta('alta', 'Ensayo que no cumple',
      ensayosMal.length + ' ensayo(s) marcado(s) como no cumple.',
      'Repetir la prueba o dejar la corrección registrada.', 15);
    aclaraciones.push('Un ensayo que no cumple aclara un punto concreto: ese elemento no alcanzó el valor esperado en esa prueba. No condena toda la obra; pide corrección y nueva prueba de ese punto.');
  }
  const vencidos = portal.cronograma.filter((e) => e.estado === 'Retrasada');
  if (vencidos.length) {
    alerta('media', 'Etapas vencidas',
      vencidos.length + ' etapa(s) del cronograma pasaron su fecha.',
      'Actualizar fechas o cerrar las etapas terminadas.', 8);
  }
  if (clima && clima.riesgo !== 'bajo') {
    const actividadReciente = portal.bitacora.slice(0, 5)
      .map((b) => (b.titulo + ' ' + b.descripcion).toLowerCase()).join(' ');
    const sensible = /vaciado|concreto|excavaci|techo|pintura|impermeabil|formaleta|gr[uú]a|andamio/
      .test(actividadReciente);
    alerta(clima.riesgo === 'alto' ? 'alta' : 'media',
      'Clima con riesgo ' + clima.riesgo, clima.lectura,
      clima.recomendaciones[0], clima.riesgo === 'alto' ? 12 : 6);
    clima.aclaraciones.forEach((a) => aclaraciones.push(a));
    if (sensible) {
      aclaraciones.push('Punto clave: la actividad reciente registrada es sensible al clima. Con este pronóstico, esa tarea es la primera que se protege o se mueve de hora.');
    }
  } else if (clima) {
    aclaraciones.push(clima.aclaraciones[0]);
  }
  salud = Math.max(0, Math.min(100, Math.round(salud)));
  const nivel = salud >= 85 ? 'saludable' : (salud >= 65 ? 'atención' : 'crítica');
  const proximosPasos = alertas.slice(0, 4).map((a) => a.accion);
  if (!proximosPasos.length) {
    proximosPasos.push('Mantener bitácora y fotos al día para que el cliente vea el avance vivo.');
  }
  return {
    viva: true, salud, nivel, avance, diasEntrega,
    resumen: portal.obra.nombre + ' va en ' + avance + '% de avance, estado ' +
      portal.obra.estado + (diasEntrega === null ? '' :
        diasEntrega >= 0 ? ', faltan ' + diasEntrega + ' día(s) para la entrega' :
        ', entrega vencida hace ' + Math.abs(diasEntrega) + ' día(s)') +
      '. Salud de la obra según la IA: ' + salud + '/100 (' + nivel + ').',
    alertas, aclaraciones: [...new Set(aclaraciones)].slice(0, 6), proximosPasos,
    clima: clima || null,
    datos: {
      fotos: portal.fotos.length, bitacora: portal.bitacora.length,
      documentos: portal.documentos.length, etapas: portal.cronograma.length,
      ultimaBitacora, ultimaFoto, diasSinBitacora, diasSinFoto
    }
  };
}
function normalizarPregunta(v) {
  return texto(v, 500).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function responderIaViva(pregunta, portal, analisis) {
  const q = normalizarPregunta(pregunta);
  const obra = portal.obra;
  const clima = analisis && analisis.clima;
  const sugerencias = ['¿Cómo va mi obra?', 'Dame un resumen para el cliente',
    '¿Va a llover?', '¿Cuándo es la entrega?', '¿Qué hicieron último?',
    '¿Qué recomiendas?', 'Aclárame los puntos importantes'];
  const responder = (respuesta, extra) => Object.assign({
    respuesta, aclaraciones: (analisis && analisis.aclaraciones) || [],
    alertas: (analisis && analisis.alertas) || [], sugerencias
  }, extra || {});
  if (/^(hola|buenas|saludos)\b/.test(q)) {
    return responder('Hola. Estoy viva en tu proyecto ' + obra.nombre +
      ': leo el avance, la bitácora, las fotos y el clima de la zona. Pregúntame cómo va, si va a llover o qué sigue.');
  }
  if (/gracias/.test(q)) return responder('Con gusto. Sigo atenta a tu obra y al clima.');
  if (/clima|lluv|llover|viento|calor|tormenta|pronostico|tiempo hace|temperatura/.test(q)) {
    if (!clima) {
      return responder('En este momento no pude leer el clima en vivo de la zona' +
        (obra.lat === '' ? ' porque la obra no tiene coordenadas registradas' : '') +
        '. En cuanto haya coordenadas y conexión, te lo aclaro con datos reales.');
    }
    return responder(clima.lectura + ' ' + clima.recomendaciones[0],
      { aclaraciones: clima.aclaraciones });
  }
  if (/entrega|termina|cuando.*(acaba|finaliza|entregan)|falta.*dia/.test(q)) {
    if (!obra.fecha_entrega) {
      return responder('Todavía no hay fecha de entrega registrada en ' + obra.nombre +
        '. El avance va en ' + obra.avance + '%.');
    }
    const d = analisis.diasEntrega;
    return responder('La entrega registrada es el ' + obra.fecha_entrega.slice(0, 10) +
      (d === null ? '.' : d >= 0 ? ': faltan ' + d + ' día(s).' :
        ': venció hace ' + Math.abs(d) + ' día(s).') +
      ' El avance va en ' + obra.avance + '%.');
  }
  if (/foto|imagen|evidencia/.test(q)) {
    return responder(portal.fotos.length
      ? 'Hay ' + portal.fotos.length + ' fotografía(s) compartida(s). La más reciente: ' +
        (analisis.datos.ultimaFoto ? analisis.datos.ultimaFoto.slice(0, 10) : 'sin fecha') +
        '. Puedes verlas y bajarlas en la pestaña Fotos.'
      : 'Todavía no hay fotografías compartidas. Cuando tu ingeniero suba la primera, aparecerá aquí y podrás bajarla.');
  }
  if (/bitacora|ultimo|hicieron|actividad|hoy|ayer|registro/.test(q)) {
    const ultimo = portal.bitacora[0];
    return responder(ultimo
      ? 'Lo último registrado: ' + ultimo.titulo +
        (ultimo.descripcion ? ' — ' + ultimo.descripcion : '') +
        (ultimo.fecha ? ' (' + ultimo.fecha.slice(0, 10) + ')' : '') +
        '. En total hay ' + portal.bitacora.length + ' registro(s) que puedes bajar.'
      : 'Todavía no hay registros de bitácora compartidos.');
  }
  if (/documento|plano|pdf|archivo/.test(q)) {
    return responder(portal.documentos.length
      ? 'Hay ' + portal.documentos.length + ' documento(s): ' +
        portal.documentos.slice(0, 4).map((d) => d.nombre).join(', ') +
        '. Están en la pestaña Documentos para ver y bajar.'
      : 'Todavía no hay documentos compartidos.');
  }
  if (/sigue|proxim|etapa|cronograma|plan/.test(q)) {
    const etapa = portal.cronograma.find((e) => e.estado !== 'Completada');
    return responder((etapa
      ? 'La etapa que sigue en el cronograma es ' + etapa.nombre +
        (etapa.fin ? ' con fecha ' + etapa.fin.slice(0, 10) : '') + '. '
      : 'No hay etapas pendientes en el cronograma compartido. ') +
      'Próximo paso según la IA: ' + analisis.proximosPasos[0]);
  }
  if (/resumen|informe|reporte|ejecutivo|presentar|compartir/.test(q)) {
    return responder('Resumen para el cliente de ' + obra.nombre + ': ' + analisis.resumen +
      ' Última actividad: ' + (portal.bitacora[0]
        ? portal.bitacora[0].titulo + (portal.bitacora[0].fecha
          ? ' (' + portal.bitacora[0].fecha.slice(0, 10) + ')' : '')
        : 'sin bitácora todavía') +
      '. Evidencia visible: ' + analisis.datos.fotos + ' foto(s), ' +
      analisis.datos.bitacora + ' registro(s) y ' + analisis.datos.documentos +
      ' documento(s). ' + (analisis.alertas.length
        ? 'Punto a cuidar: ' + analisis.alertas[0].titulo + '.'
        : 'Sin alertas en este momento.') +
      ' Próximo paso: ' + analisis.proximosPasos[0]);
  }
  if (/recomiend|consejo|que (debo|hago|hacemos)|prioridad|atender primero/.test(q)) {
    return responder('Mi recomendación para ' + obra.nombre + ': ' +
      analisis.proximosPasos.slice(0, 3).join(' ') +
      (clima && clima.riesgo !== 'bajo' ? ' Y por el clima: ' + clima.recomendaciones[0] : ''));
  }
  if (/seguridad|incidencia|ensayo|calidad|prueba de/.test(q)) {
    const puntos = analisis.alertas.filter((a) =>
      /incidencia|ensayo|crítico/i.test(a.titulo));
    return responder(puntos.length
      ? 'En seguridad y calidad veo: ' + puntos.map((a) => a.titulo + ' (' + a.detalle + ')').join('; ') +
        '. ' + puntos[0].accion
      : 'No veo incidencias abiertas ni ensayos sin cumplir en ' + obra.nombre +
        '. La salud según la IA va en ' + analisis.salud + '/100.');
  }
  if (/riesgo|problema|alerta|atraso|retraso|mal|critic/.test(q)) {
    return responder(analisis.alertas.length
      ? 'Puntos a cuidar: ' + analisis.alertas.map((a) => a.titulo).join('; ') +
        '. ' + analisis.alertas[0].detalle
      : 'No veo alertas en este momento. ' + analisis.resumen);
  }
  if (/quien|ingeniero|contacto|telefono|whatsapp|responsable/.test(q)) {
    return responder('El responsable registrado es ' +
      (portal.ingeniero.nombre || obra.responsable || 'el equipo de obra') +
      (portal.ingeniero.telefono ? '. Puedes contactarlo por WhatsApp desde el botón de contacto.' :
        '. Todavía no hay teléfono de contacto configurado.'));
  }
  if (/donde|ubicacion|direccion|mapa|zona/.test(q)) {
    return responder('La obra está registrada en ' + (obra.ubicacion || 'ubicación por confirmar') +
      (obra.lat !== '' ? '. El botón Ver en mapa te lleva al punto exacto.' : '.'));
  }
  if (/aclara|explica|significa|punto|entiendo|duda/.test(q)) {
    return responder('Te aclaro los puntos importantes de ' + obra.nombre + ': ' +
      analisis.resumen,
      { aclaraciones: analisis.aclaraciones.length ? analisis.aclaraciones :
        ['Todo se ve en orden: avance, bitácora y clima sin señales de riesgo.'] });
  }
  if (/avance|porcentaje|como va|estado|salud/.test(q)) {
    return responder(analisis.resumen + (clima ? ' ' + clima.lectura : ''));
  }
  return responder(analisis.resumen +
    ' Puedo aclararte el clima, la entrega, las fotos, la bitácora, los documentos o los riesgos.');
}
function analizarEcosistemaIa(estado, presencias, enlaces) {
  const obras = listaCliente(estado && estado.obras).filter((o) => !o.archivada);
  const analisis = obras.map((o) => {
    const a = analizarObraIa(estado, o, null);
    return { id: texto(o.id, 120), nombre: texto(o.name, 200), salud: a.salud,
      nivel: a.nivel, avance: a.avance, alertas: a.alertas };
  }).sort((a, b) => a.salud - b.salud);
  const presencia = resumenPresencias(presencias || []);
  const enlacesVigentes = (Array.isArray(enlaces) ? enlaces : []).filter(enlaceVigente).length;
  const criticas = analisis.filter((a) => a.nivel === 'crítica');
  const atencion = analisis.filter((a) => a.nivel === 'atención');
  return {
    viva: true, generadoEn: ahora(),
    resumen: 'Ecosistema vivo: ' + obras.length + ' obra(s) activa(s), ' +
      criticas.length + ' crítica(s), ' + atencion.length + ' en atención, ' +
      enlacesVigentes + ' enlace(s) de cliente vigente(s) y ' +
      presencia.enLinea + ' cliente(s) viendo su portal ahora.',
    obras: analisis, criticas: criticas.length, atencion: atencion.length,
    enlacesVigentes, presencia,
    alertas: analisis.flatMap((a) => a.alertas.map((x) =>
      Object.assign({ obra: a.nombre, obraId: a.id }, x))).slice(0, 20)
  };
}

async function resolverEnlaceCliente(almacen, segmento) {
  const seg = texto(segmento, 180);
  let enlace = await almacen.getEnlacePorHash(hash(seg));
  if (enlace) return { enlace, token: seg };
  const token = tokenDesdeSegmento(seg);
  if (token !== seg) {
    enlace = await almacen.getEnlacePorHash(hash(token));
    if (enlace) return { enlace, token };
  }
  return { enlace: null, token };
}
function obraDesdeSegmento(obras, segmento) {
  let seg = texto(segmento, 180);
  try { seg = decodeURIComponent(seg); } catch (e) { /* queda como viene */ }
  const candidatos = [seg];
  if (seg.includes('--')) candidatos.push(seg.split('--').pop());
  for (const id of candidatos) {
    const obra = (obras || []).find((o) => String(o.id) === id);
    if (obra) return obra;
  }
  return null;
}
async function contextoPortalCliente(almacen, env, segmento, obraPedida) {
  const { enlace, token } = await resolverEnlaceCliente(almacen, segmento);
  if (!enlaceVigente(enlace)) return null;
  const guardado = await almacen.getEstado(enlace.usuarioId);
  const estado = guardado && guardado.estado ? guardado.estado : {};
  const obras = listaCliente(estado.obras).filter((o) => !o.archivada);
  const esTodas = enlace.obraId === 'todas' || enlace.obraId === 'auto' ||
    enlace.obraId === 'cliente';
  const permitidas = obrasPermitidasEnlace(enlace, obras);
  let obra = null;
  if (esTodas) {
    obra = obraPedida ? obraDesdeSegmento(permitidas, obraPedida)
      : (permitidas[0] || null);
    if (obraPedida && !obra) return null;
  } else {
    if (obraPedida && !obraDesdeSegmento(
      obras.filter((o) => String(o.id) === String(enlace.obraId)), obraPedida)) return null;
    obra = obras.find((o) => String(o.id) === String(enlace.obraId)) || null;
  }
  if (!obra) return null;
  const perfil = perfilDueno(estado);
  const coords = parseCoords(obra);
  const climaPermitido = perfil.tipoIa === 'completa' || perfil.tipoIa === 'clima';
  const clima = climaPermitido && coords
    ? await obtenerClimaIa(env, coords.lat, coords.lng) : null;
  const ayuda = await leerConfigAyuda(almacen);
  const portal = datosPortalCliente(estado, obra, token, enlace, guardado, ayuda);
  const analisis = analizarObraIa(estado, obra, clima, portal);
  portal.obras = (esTodas ? permitidas : [obra]).map((o) => ({
    id: texto(o.id, 120), nombre: texto(o.name, 200),
    avance: avanceDeObra(o),
    estado: texto(o.estado, 80), zona: texto(o.zone, 160),
    seleccionada: String(o.id) === String(obra.id)
  }));
  portal.clima = clima;
  portal.ia = Object.assign({}, portal.ia, {
    salud: analisis.salud, nivel: analisis.nivel, resumen: analisis.resumen,
    alertas: analisis.alertas, aclaraciones: analisis.aclaraciones,
    proximosPasos: analisis.proximosPasos
  });
  return { enlace, token, guardado, estado, obras: permitidas, obra, esTodas, perfil, clima, portal, analisis };
}
function resumenIaAdmin(clientes, proyectos, presencias) {
  const presencia = resumenPresencias(presencias || []);
  const criticos = (proyectos || []).filter((p) =>
    /cr[ií]tic/i.test(texto(p.value && p.value.estado, 80)));
  const hace7 = Date.now() - 7 * 86400000;
  const sinMovimiento = (proyectos || []).filter((p) =>
    new Date(p.updated_at).getTime() < hace7);
  return {
    viva: true, generadoEn: ahora(),
    clientes: (clientes || []).length, proyectos: (proyectos || []).length,
    proyectosCriticos: criticos.length, sinMovimiento7Dias: sinMovimiento.length,
    presencia,
    resumen: 'Ecosistema vivo: ' + (clientes || []).length + ' cliente(s), ' +
      (proyectos || []).length + ' proyecto(s), ' + criticos.length +
      ' en estado crítico y ' + presencia.enLinea +
      ' cliente(s) viendo su portal ahora mismo.'
  };
}

function paginaCliente(obra, entradas, expiraEn, volver, tokenEnlace) {
  const avance = Math.max(0, Math.min(100, numero(obra.avance, 0)));
  const lista = (v) => (Array.isArray(v) ? v : []);
  const campo = (x, nombres) => {
    for (const n of nombres) if (x && x[n] !== undefined && x[n] !== null && String(x[n]).trim() !== '') return x[n];
    return '';
  };
  const adjuntoUrl = (a) => {
    const u = typeof a === 'string' ? a : ((a && (a.url || a.datos || a.src)) || '');
    return /^\/api\/(fotos|archivos)\//.test(u)
      ? u + (tokenEnlace ? '?enlace=' + encodeURIComponent(tokenEnlace) : '') : '';
  };
  const esPdfAdjunto = (a) => {
    const u = adjuntoUrl(a);
    const tipo = String((a && (a.tipo || a.mime)) || '').toLowerCase();
    const nombre = String((a && a.nombre) || '').toLowerCase();
    return u.startsWith('/api/archivos/') || tipo === 'application/pdf' || nombre.endsWith('.pdf');
  };
  const fotos = lista(obra.fotos)
    .filter((f) => f && adjuntoUrl(f.src) && !esPdfAdjunto(f)).slice(-60).reverse();
  const bitacora = lista(entradas)
    .filter((x) => x && String(x.obra || '') === String(obra.id))
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 100);
  const evidencias = lista(obra.evidencias).slice(-30).reverse();
  const seguridad = lista(obra.seguridad).slice(-30).reverse();
  const ensayos = lista(obra.ensayos).slice(-20).reverse();
  const incidencias = lista(obra.incidencias).slice(-30).reverse();
  const visitas = lista(obra.visitas).slice(-30).reverse();
  const planos = lista(obra.planos).slice(-30).reverse();
  const asistencia = lista(obra.asistencia).slice(-21).reverse();
  const vencimientos = lista(obra.vencimientos).filter((v) => v && v.fecha)
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))).slice(0, 12);
  const equipos = lista(obra.equipos);
  const herramientas = lista(obra.herramientas);
  const almacen = lista(obra.almacen);
  const notas = lista(obra.notas).slice(-20).reverse();
  const seccion = (titulo, cuerpo) => cuerpo
    ? '<section><h2>' + titulo + '</h2>' + cuerpo + '</section>' : '';
  const adjuntoHtml = (a) => {
    const u = adjuntoUrl(a);
    if (!u) return '';
    if (esPdfAdjunto(a)) {
      const nombre = (a && a.nombre) || 'Documento PDF';
      return '<div class="adj"><a href="' + escaparHtml(u) + '" target="_blank" rel="noopener">' +
        'Ver documento: ' + escaparHtml(nombre) + '</a></div>';
    }
    return '<div class="adj"><a href="' + escaparHtml(u) + '" target="_blank" rel="noopener">' +
      '<img src="' + escaparHtml(u) + '" alt="Foto adjunta" loading="lazy" decoding="async"></a></div>';
  };
  const firmaHtml = (x) => {
    const img = String((x && x.firmaImagen) || '');
    const segura = /^\/api\/(fotos|archivos)\//.test(img) || /^data:image\/(png|jpeg|jpg|webp);base64,/.test(img);
    const quien = campo(x, ['firmadoPor', 'resp', 'responsable']);
    if (!segura && !quien) return '';
    return '<div class="firma">' + (segura ? '<img src="' + escaparHtml(img) + '" alt="Firma" loading="lazy">' : '') +
      '<span>' + (quien ? 'Firmado por ' + escaparHtml(quien) : 'Firmado') +
      (x.hash ? ' · Firma ' + escaparHtml(String(x.hash).slice(0, 12)) : '') + '</span></div>';
  };
  const item = (titulo, meta, cuerpo, adj) =>
    '<div class="item">' + (titulo ? '<b>' + escaparHtml(titulo) + '</b> ' : '') +
    (meta ? '<span class="muted">' + escaparHtml(meta) + '</span>' : '') +
    (cuerpo ? '<div class="texto">' + escaparHtml(cuerpo) + '</div>' : '') + adjuntoHtml(adj) + '</div>';
  const penalidad = !obra.penalidadTipo ? ''
    : (obra.penalidadTipo === 'monto'
        ? 'RD$ ' + numero(obra.penalidadValor, 0).toLocaleString('es-DO') + ' por día de atraso'
        : numero(obra.penalidadValor, 0) + '% del monto por día de atraso')
      + (obra.penalidadTope !== '' && obra.penalidadTope != null
          ? ', tope ' + obra.penalidadTope + '% del monto' : '');
  const diasRestantes = (() => {
    if (!obra.cronoEntrega) return '';
    const fin = new Date(obra.cronoEntrega); const hoy = new Date();
    if (isNaN(fin.getTime())) return '';
    const dias = Math.ceil((fin.setHours(23,59,59,999) - hoy.getTime()) / 86400000);
    return dias < 0 ? Math.abs(dias) + ' días de atraso' : dias === 0 ? 'Entrega hoy' : dias + ' días restantes';
  })();
  const datos = [
    ['Estado', obra.estado], ['Código', obra.code], ['Zona', obra.zone],
    ['Lugar', obra.lugar], ['Responsable', obra.resp],
    ['Inicio', obra.cronoInicio ? fechaCliente(obra.cronoInicio) : ''],
    ['Entrega estimada', obra.cronoEntrega ? fechaCliente(obra.cronoEntrega) : ''],
    ['Tiempo', diasRestantes], ['Penalidad por atraso', penalidad]
  ].filter((d) => d[1]);
  const movimientos = []
    .concat(bitacora.map((x) => ({ fecha: x.fecha, tipo: x.tipo || 'Bitácora', texto: x.act, quien: x.resp })))
    .concat(evidencias.map((x) => ({ fecha: x.fecha, tipo: 'Evidencia', texto: campo(x, ['texto','descripcion']) || x.estado, quien: x.resp })))
    .concat(seguridad.map((x) => ({ fecha: x.fecha, tipo: 'Seguridad', texto: campo(x, ['descripcion','texto']) || x.tipo, quien: x.resp })))
    .concat(ensayos.map((x) => ({ fecha: x.fecha, tipo: 'Ensayo', texto: (x.tipo || '') + (x.cumple ? ' · Cumple' : ' · No cumple'), quien: x.resp })))
    .concat(incidencias.map((x) => ({ fecha: campo(x, ['fecha','creadaEn']), tipo: 'Incidencia', texto: campo(x, ['titulo','descripcion','texto']), quien: x.resp })))
    .concat(visitas.map((x) => ({ fecha: x.fecha, tipo: 'Visita', texto: campo(x, ['observacion','texto','descripcion']), quien: campo(x, ['visitante','resp','responsable']) })))
    .concat(fotos.map((f) => ({ fecha: f.fecha, tipo: 'Foto', texto: campo(f, ['descripcion','desc','nota','name']), quien: f.resp })))
    .filter((x) => x.fecha || x.texto)
    .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 40);
  return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow">' +
    '<link rel="icon" type="image/png" href="/03-Compartido/icon-192.png?v=4.12.102UI">' +
    '<title>' + escaparHtml(obra.name) + ' · Avance de obra</title><style>' +
    '*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;' +
    'background:linear-gradient(180deg,#f8fafc,#eef2f7);color:#111827;line-height:1.5}' +
    '.caja{max-width:820px;margin:0 auto;padding:24px 16px 48px}' +
    '.marca{display:flex;align-items:center;gap:10px;font-size:12px;letter-spacing:.16em;font-weight:900;color:#b91c1c}' +
    '.marca img{width:46px;height:46px;border-radius:12px;object-fit:cover;border:1px solid #e5e7eb;background:#fff}' +
    '.solo{display:inline-block;margin-top:12px;background:#111827;color:#fff;border-radius:99px;padding:4px 10px;font-size:11px;font-weight:800;letter-spacing:.06em}' +
    'h1{font-size:30px;line-height:1.12;margin:8px 0 2px}.zona{color:#475569;margin:0 0 16px}' +
    '.tarjeta{background:#fff;border:1px solid #e5e7eb;border-radius:18px;padding:18px;margin:0 0 14px;box-shadow:0 8px 24px rgba(15,23,42,.06)}' +
    '.barra{height:11px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin:10px 0 6px}' +
    '.barra i{display:block;height:100%;background:linear-gradient(90deg,#15803d,#22c55e);border-radius:99px}' +
    '.fila{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}' +
    '.datos{display:grid;grid-template-columns:repeat(auto-fit,minmax(138px,1fr));gap:10px 18px;margin-top:14px}' +
    '.datos span{color:#64748b;font-size:12px;display:block;text-transform:uppercase;letter-spacing:.05em;font-weight:800}' +
    '.datos b{color:#0f172a}.muted{color:#64748b;font-size:13px}section{margin:24px 0}h2{font-size:17px;margin:0 0 10px;color:#0f172a}' +
    '.fotos{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:10px}' +
    '.fotos figure{margin:0;background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:6px}.fotos img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;display:block}' +
    '.fotos figcaption{font-size:11.5px;color:#475569;margin-top:5px;line-height:1.35}' +
    '.item{background:#fff;border:1px solid #e5e7eb;border-radius:14px;padding:12px 14px;margin:0 0 8px;box-shadow:0 2px 10px rgba(15,23,42,.04)}' +
    '.item .texto{margin-top:4px;white-space:pre-wrap}.meta{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0}' +
    '.adj img{width:auto;max-width:min(230px,100%);max-height:170px;object-fit:cover;border-radius:11px;display:block;margin-top:8px}' +
    '.pill{display:inline-block;font-size:11px;font-weight:800;color:#fff;border-radius:99px;padding:2px 9px}' +
    '.firma{display:flex;align-items:center;gap:9px;margin-top:9px;color:#334155;font-size:12.5px}.firma img{height:42px;max-width:150px;object-fit:contain;background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:3px}' +
    '.mov{display:grid;grid-template-columns:118px 1fr;gap:10px}.mov time{color:#64748b;font-size:12px;font-weight:700}' +
    '@media(max-width:560px){.caja{padding:18px 12px 42px}h1{font-size:25px}.fotos{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.mov{grid-template-columns:1fr;gap:2px}.adj img{max-width:180px;max-height:140px}}' +
    'footer{color:#94a3b8;font-size:12px;margin-top:28px}</style></head><body><div class="caja">' +
    '<div class="marca"><img src="/03-Compartido/logo-vigia.png?v=4.12.102UI" alt="VIGIA"><span>VIGIA · CONTROL LEGAL DE OBRA</span></div>' +
    '<span class="solo">SOLO LECTURA PARA EL CLIENTE</span>' +
    (volver ? '<p><a href="' + escaparHtml(volver) + '">← Todas las obras</a></p>' : '') +
    '<h1>' + escaparHtml(obra.name) + '</h1>' +
    '<p class="zona">' + escaparHtml(obra.zone || '') +
      (obra.sub ? ' · ' + escaparHtml(obra.sub) : '') + '</p>' +
    '<div class="tarjeta"><div class="fila"><b>Avance general</b><b>' + avance + '%</b></div>' +
    '<div class="barra"><i style="width:' + avance + '%"></i></div>' +
    (datos.length ? '<div class="datos">' + datos.map((d) =>
      '<div><span>' + escaparHtml(d[0]) + '</span><b>' + escaparHtml(d[1]) + '</b></div>').join('') +
      '</div>' : '') + '</div>' +
    seccion('Movimientos y acciones recientes', movimientos.length ? movimientos.map((x) =>
      '<div class="item mov"><time>' + fechaHoraCliente(x.fecha) + '</time><div><b>' + escaparHtml(x.tipo) + '</b>' +
      (x.quien ? ' <span class="muted">· ' + escaparHtml(x.quien) + '</span>' : '') +
      (x.texto ? '<div class="texto">' + escaparHtml(x.texto) + '</div>' : '') + '</div></div>').join('') : '') +
    seccion('Fotos de la obra (' + fotos.length + ')', fotos.length
      ? '<div class="fotos">' + fotos.map((f) =>
          '<figure><a href="' + escaparHtml(adjuntoUrl(f.src)) + '" target="_blank" rel="noopener">' +
          '<img src="' + escaparHtml(adjuntoUrl(f.src)) + '" alt="' + escaparHtml(f.name || 'Foto de obra') +
          '" loading="lazy" decoding="async"></a><figcaption>' +
          escaparHtml(campo(f, ['descripcion','desc','nota','name'])) +
          (f.fecha ? '<br>' + fechaHoraCliente(f.fecha) : '') +
          (f.ubicacion ? '<br>' + escaparHtml(f.ubicacion) : '') + '</figcaption></figure>').join('') +
        '</div>' : '') +
    seccion('Bitácora de obra (' + bitacora.length + ')', bitacora.length ? bitacora.map((x) => {
      const color = x.estado === 'Aprobado' ? '#15803d' : (x.estado === 'Crítica' ? '#b91c1c' : '#b45309');
      const detalle = [campo(x, ['detalle','observacion','descripcion']), campo(x, ['accion','acciones']), campo(x, ['requerimiento','requerimientos']), x.clima ? 'Clima: ' + x.clima : ''].filter(Boolean).join('\n');
      return '<div class="item"><div class="meta"><span class="pill" style="background:' + color + '">' +
        escaparHtml(x.estado || 'Registrado') + '</span><span class="muted">' + fechaHoraCliente(x.fecha) +
        ' · ' + escaparHtml(x.tipo || '') + (x.clase ? ' · ' + escaparHtml(x.clase) : '') +
        (x.resp ? ' · ' + escaparHtml(x.resp) : '') + '</span></div><div class="texto">' +
        escaparHtml(x.act) + '</div>' + (detalle ? '<div class="texto muted">' + escaparHtml(detalle) + '</div>' : '') +
        adjuntoHtml(x.adjunto) + firmaHtml(x) + '</div>';
    }).join('') : '') +
    seccion('Cronograma y próximas fechas', vencimientos.length ? vencimientos.map((v) =>
      item(v.tipo, fechaHoraCliente(v.fecha), v.nombre)).join('') : '') +
    seccion('Incidencias', incidencias.length ? incidencias.map((x) =>
      item(campo(x, ['titulo','tipo']) || 'Incidencia',
        [x.severidad, x.estado, campo(x, ['fecha','creadaEn']) ? fechaHoraCliente(campo(x, ['fecha','creadaEn'])) : ''].filter(Boolean).join(' · '),
        [campo(x, ['descripcion','texto']), x.cierre ? 'Cierre: ' + campo(x.cierre, ['nota','texto']) : ''].filter(Boolean).join('\n'),
        x.adjunto || x.foto)).join('') : '') +
    seccion('Visitas de supervisión', visitas.length ? visitas.map((x) =>
      item(campo(x, ['visitante','resp','responsable']) || 'Visita',
        [x.estado, x.fecha ? fechaHoraCliente(x.fecha) : ''].filter(Boolean).join(' · '),
        campo(x, ['observacion','texto','descripcion','respuesta']), x.adjunto || x.foto)).join('') : '') +
    seccion('Planos y revisión vigente', planos.length ? planos.map((x) =>
      item(campo(x, ['nombre','titulo','tipo']) || 'Plano',
        [x.revision ? 'Revisión ' + x.revision : '', x.estado, x.fecha ? fechaCliente(x.fecha) : ''].filter(Boolean).join(' · '),
        campo(x, ['descripcion','nota']), x.adjunto || x.foto)).join('') : '') +
    seccion('Asistencia del personal', asistencia.length ? asistencia.map((x) =>
      item(campo(x, ['persona','nombre']) || 'Personal',
        [x.fecha ? fechaCliente(x.fecha) : '', x.cuadrilla, x.entrada ? 'Entrada ' + x.entrada : '', x.salida ? 'Salida ' + x.salida : ''].filter(Boolean).join(' · '), '')).join('') : '') +
    seccion('Evidencias de estado', evidencias.length ? evidencias.map((x) =>
      item(x.estado || 'Evidencia', x.fecha ? fechaHoraCliente(x.fecha) : '', campo(x, ['texto','descripcion']), x.adjunto || x.foto)).join('') : '') +
    seccion('Seguridad y cierres', seguridad.length ? seguridad.map((x) =>
      item(x.tipo || 'Seguridad',
        [x.estado, x.calle, x.fecha ? fechaHoraCliente(x.fecha) : ''].filter(Boolean).join(' · '),
        campo(x, ['descripcion','texto']), x.adjunto || x.foto)).join('') : '') +
    seccion('Ensayos de calidad', ensayos.length ? ensayos.map((x) =>
      '<div class="item"><span class="pill" style="background:' + (x.cumple ? '#15803d' : '#b91c1c') +
      '">' + (x.cumple ? 'Cumple' : 'No cumple') + '</span> <b>' + escaparHtml(x.tipo) + '</b>' +
      '<div class="muted">Muestra ' + escaparHtml(x.muestra) + ' · ' + fechaHoraCliente(x.fecha) +
      ' · obtenido ' + escaparHtml(x.valor) + '</div></div>').join('') : '') +
    seccion('Equipo de trabajo', equipos.length ? equipos.map((x) =>
      item(x.nombre, [x.rol, x.turno].filter(Boolean).join(' · '), '')).join('') : '') +
    seccion('Herramientas', herramientas.length ? herramientas.map((x) =>
      item(x.nombre, ['Cantidad: ' + (x.cant != null ? x.cant : ''), x.estado].filter(Boolean).join(' · '), '')).join('') : '') +
    seccion('Almacén', almacen.length ? almacen.map((x) =>
      item(x.material, 'Cantidad: ' + (x.cant != null ? x.cant : '') + ' ' + (x.unidad || ''), '')).join('') : '') +
    seccion('Notas', notas.length ? notas.map((x) =>
      item('', x.fecha ? fechaHoraCliente(x.fecha) : '', x.texto)).join('') : '') +
    '<footer>Vista de solo lectura generada por VIGIA. Enlace vigente mientras la obra avance.</footer></div></body></html>';
}
function paginaClienteTodas(obras, expiraEn, token) {
  const tarjetas = (obras || []).map((obra) => {
    const avance = Math.max(0, Math.min(100, numero(obra.avance, 0)));
    const foto = (Array.isArray(obra.fotos) ? obra.fotos : [])
      .filter((f) => f && typeof f.src === 'string' && /^\/api\/(fotos|archivos)\//.test(f.src))
      .slice(-1)[0];
    return '<a class="tarjeta" href="/cliente/' + escaparHtml(token) + '/' +
      encodeURIComponent(String(obra.id)) + '">' +
      (foto ? '<img src="' + escaparHtml(foto.src + '?enlace=' + encodeURIComponent(token)) + '" alt="">' : '') +
      '<div class="fila"><b>' + escaparHtml(obra.name) + '</b><b>' + avance + '%</b></div>' +
      '<div class="barra"><i style="width:' + avance + '%"></i></div>' +
      '<div class="fila muted"><span>' + escaparHtml(obra.zone || '') +
      (obra.estado ? ' · ' + escaparHtml(obra.estado) : '') + '</span>' +
      (obra.cronoEntrega ? '<span>Entrega: ' + fechaCliente(obra.cronoEntrega) + '</span>' : '') +
      '</div><div class="ver">Ver avance →</div></a>';
  }).join('');
  return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow">' +
    '<title>Sus obras · Avance de obra</title><style>' +
    '*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;' +
    'background:#f4f5f7;color:#111827;line-height:1.5}' +
    '.caja{max-width:760px;margin:0 auto;padding:28px 18px 48px}' +
    '.marca{font-size:12px;letter-spacing:.18em;font-weight:800;color:#b91c1c}' +
    'h1{font-size:28px;margin:6px 0 2px}.zona{color:#4b5563;margin:0 0 18px}' +
    '.tarjeta{display:block;background:#fff;border:1px solid #e5e7eb;border-radius:16px;' +
    'padding:18px;margin:0 0 14px;color:inherit;text-decoration:none}' +
    '.tarjeta img{width:100%;aspect-ratio:16/7;object-fit:cover;border-radius:12px;' +
    'display:block;margin:0 0 12px}' +
    '.barra{height:10px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin:10px 0 6px}' +
    '.barra i{display:block;height:100%;background:#15803d;border-radius:99px}' +
    '.fila{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}' +
    '.muted{color:#6b7280;font-size:13px}.ver{color:#2563eb;font-weight:700;margin-top:8px}' +
    'footer{color:#9ca3af;font-size:12px;margin-top:28px}</style></head><body><div class="caja">' +
    '<div class="marca"><img src="/03-Compartido/logo-vigia.png?v=4.12.102UI" alt="VIGIA" style="width:46px;height:46px;border-radius:12px;object-fit:cover;vertical-align:middle;margin-right:10px">VIGIA · CONTROL LEGAL DE OBRA</div>' +
    '<h1>Sus obras</h1>' +
    '<p class="zona">Toque una obra para ver su avance, fotos y bitácora. Solo lectura.</p>' +
    (tarjetas || '<p class="zona">Todavía no hay obras para mostrar.</p>') +
    '<footer>Vista de solo lectura generada por VIGIA. Enlace vigente mientras la obra avance.</footer></div></body></html>';
}
function paginaEnlaceVencido() {
  return '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="noindex,nofollow"><title>Enlace no disponible</title></head>' +
    '<body style="font-family:system-ui,sans-serif;background:#f4f5f7;color:#111827;' +
    'display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center">' +
    '<div><div style="font-size:12px;letter-spacing:.18em;font-weight:800;color:#b91c1c">VIGIA</div>' +
    '<h1 style="font-size:22px">Este enlace ya no está disponible</h1>' +
    '<p style="color:#4b5563">Pida a su ingeniero un enlace nuevo para ver el avance de la obra.</p>' +
    '</div></body></html>';
}

/* ---------------- avisos push (Web Push sin dependencias) ----------------
   Claves VAPID en Render: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y
   VAPID_SUBJECT (opcional). El admin genera el par en
   GET /api/admin/push/generar-claves y pega los valores en Render.
   La clave privada nunca sale del servidor. */
function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function desdeB64url(textoB64) {
  return Buffer.from(String(textoB64 || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}
function clavesVapid(env) {
  const publica = String(env.VAPID_PUBLIC_KEY || '').trim();
  const privada = String(env.VAPID_PRIVATE_KEY || '').trim();
  if (!publica || !privada) return null;
  try {
    const cruda = desdeB64url(publica);
    if (cruda.length !== 65 || cruda[0] !== 4) return null;
    if (desdeB64url(privada).length !== 32) return null;
    return { publica, privada, cruda };
  } catch (e) { return null; }
}
function generarClavesVapid() {
  const par = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwkPublica = par.publicKey.export({ format: 'jwk' });
  const jwkPrivada = par.privateKey.export({ format: 'jwk' });
  const cruda = Buffer.concat([
    Buffer.from([4]), desdeB64url(jwkPublica.x), desdeB64url(jwkPublica.y)
  ]);
  return { publica: b64url(cruda), privada: b64url(desdeB64url(jwkPrivada.d)) };
}
function jwtVapid(env, claves, endpoint) {
  const aud = new URL(endpoint).origin;
  const cabecera = b64url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const cuerpo = b64url(Buffer.from(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: String(env.VAPID_SUBJECT || 'https://vigia-sio1.onrender.com').trim()
  })));
  const datos = cabecera + '.' + cuerpo;
  const llave = crypto.createPrivateKey({
    key: {
      kty: 'EC', crv: 'P-256',
      x: b64url(claves.cruda.subarray(1, 33)),
      y: b64url(claves.cruda.subarray(33, 65)),
      d: claves.privada
    },
    format: 'jwk'
  });
  const firma = crypto.sign('sha256', Buffer.from(datos),
    { key: llave, dsaEncoding: 'ieee-p1363' });
  return datos + '.' + b64url(firma);
}
function hkdfPush(sal, ikm, info, largo) {
  const prk = crypto.createHmac('sha256', sal).update(ikm).digest();
  let salida = Buffer.alloc(0);
  let bloque = Buffer.alloc(0);
  for (let i = 1; salida.length < largo; i++) {
    bloque = crypto.createHmac('sha256', prk)
      .update(Buffer.concat([bloque, info, Buffer.from([i])])).digest();
    salida = Buffer.concat([salida, bloque]);
  }
  return salida.subarray(0, largo);
}
function cifrarPush(suscripcion, carga) {
  const publicaCliente = desdeB64url(suscripcion.keys.p256dh);
  const secretoAuth = desdeB64url(suscripcion.keys.auth);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const publicaServidor = ecdh.getPublicKey();
  const compartido = ecdh.computeSecret(publicaCliente);
  const info = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), publicaCliente, publicaServidor
  ]);
  const ikm = hkdfPush(secretoAuth, compartido, info, 32);
  const sal = crypto.randomBytes(16);
  const cek = hkdfPush(sal, ikm,
    Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfPush(sal, ikm,
    Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);
  const cifrador = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const textoPlano = Buffer.concat([Buffer.from(carga, 'utf8'), Buffer.from([2])]);
  const cifrado = Buffer.concat([cifrador.update(textoPlano), cifrador.final()]);
  const etiqueta = cifrador.getAuthTag();
  const cabecera = Buffer.alloc(21);
  sal.copy(cabecera, 0);
  cabecera.writeUInt32BE(4096, 16);
  cabecera[20] = publicaServidor.length;
  return Buffer.concat([cabecera, publicaServidor, cifrado, etiqueta]);
}
function enviarPushUno(env, claves, suscripcion, carga) {
  return new Promise((resolver) => {
    let destino;
    try { destino = new URL(suscripcion.endpoint); } catch (e) { resolver(0); return; }
    if (destino.protocol !== 'https:') { resolver(0); return; }
    let cuerpo;
    try { cuerpo = cifrarPush(suscripcion, carga); } catch (e) { resolver(0); return; }
    const peticion = https.request({
      hostname: destino.hostname,
      port: destino.port || 443,
      path: destino.pathname + destino.search,
      method: 'POST',
      headers: {
        Authorization: 'vapid t=' + jwtVapid(env, claves, suscripcion.endpoint) +
          ', k=' + claves.publica,
        TTL: '86400',
        Urgency: 'normal',
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': cuerpo.length
      },
      timeout: 15000
    }, (respuesta) => {
      respuesta.resume();
      respuesta.on('end', () => resolver(respuesta.statusCode || 0));
    });
    peticion.on('timeout', () => { peticion.destroy(); resolver(0); });
    peticion.on('error', () => resolver(0));
    peticion.end(cuerpo);
  });
}
async function enviarPushA(almacen, env, filtro, aviso) {
  const claves = clavesVapid(env);
  if (!claves) {
    throw new ErrorHttp(503,
      'Faltan las claves VAPID en Render (VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY).');
  }
  const carga = JSON.stringify({
    titulo: texto(aviso && aviso.titulo, 120) || 'VIGIA',
    texto: texto(aviso && aviso.texto, 300),
    url: texto(aviso && aviso.url, 300) || '/'
  });
  const registros = await almacen.listRecords('nexgile_push', 5000);
  let enviados = 0;
  let equipos = 0;
  for (const registro of registros) {
    const sub = registro.value || {};
    if (filtro && filtro.usuarioId &&
        String(sub.usuarioId) !== String(filtro.usuarioId)) continue;
    if (filtro && filtro.email &&
        String(sub.email || '').toLowerCase() !== String(filtro.email).toLowerCase()) continue;
    if (!sub.suscripcion || !sub.suscripcion.endpoint) continue;
    equipos++;
    const estado = await enviarPushUno(env, claves, sub.suscripcion, carga);
    if (estado >= 200 && estado < 300) enviados++;
    else if (estado === 404 || estado === 410) {
      /* Equipo que ya no existe: se limpia solo. */
      await almacen.deleteRecord('nexgile_push', registro.id).catch(() => {});
    }
  }
  return { enviados, equipos };
}

function crearServidor(opciones) {
  const opts = opciones || {};
  const env = opts.env || process.env;
  const almacen = opts.almacen;
  const estadoArranque = opts.estadoArranque || { listo: true };
  const validarToken = opts.validarToken || crearValidadorSupabase(env);
  programarRespaldos(almacen, env);

  const golpes = new Map();
  function ipCliente(req) {
    const ajusteProxy = String(env.VIGIA_TRUST_PROXY || '').toLowerCase();
    const confiarProxy = ajusteProxy === 'true' || (ajusteProxy !== 'false' && !!env.RENDER);
    if (confiarProxy) {
      /* El proxy confiable agrega la IP real al FINAL de la cadena; el
         primer valor lo puede falsificar el cliente para evadir limites. */
      const partes = String(req.headers['x-forwarded-for'] || '')
        .split(',').map((x) => x.trim()).filter(Boolean);
      const reenviada = partes.length ? partes[partes.length - 1] : '';
      if (/^[0-9a-fA-F:.]{3,64}$/.test(reenviada)) return reenviada;
    }
    return String(req.socket && req.socket.remoteAddress || '');
  }
  /* Motores en vivo (JavaScript): eventos SSE para que los anuncios
     del admin lleguen al momento, sin esperar el polling. No cambia
     la logica: la publica escucha y usa su misma cargarAnuncios. */
  const clientesEventos = new Set();
  globalThis.__vigiaEmitirEvento = emitirEvento;
  function emitirEvento(tipo) {
    const linea = 'event: ' + tipo + '\ndata: {}\n\n';
    for (const r of clientesEventos) {
      try { r.write(linea); } catch (e) { clientesEventos.delete(r); }
    }
  }
  /* Respaldo JavaScript de los motores: si en el servidor falta el
     binario C++, Java o Python, el calculo sale igual con la misma
     formula y la misma respuesta. El motor original manda primero. */
  function redondearMotor(v) { return Math.round(v * 100) / 100; }
  function motorCubicacionJS(datos) {
    const d = datos || {};
    if (d.ribbon) {
      let anchoPantalla = Number(d.ancho) || 0;
      let avance = Number(d.avance) || 0;
      anchoPantalla = Math.max(240, Math.min(5120, anchoPantalla));
      avance = Math.max(0, Math.min(100, avance));
      const columnas = anchoPantalla >= 901 ? 4 : 2;
      return { ok: true, modo: 'ribbon', columnas,
        corte: anchoPantalla >= 901 ? 16 : (anchoPantalla >= 521 ? 14 : 12),
        tarjetaAncho: redondearMotor((anchoPantalla - (columnas + 1) * 12) / columnas),
        brilloMs: avance >= 75 ? 5200 : (avance >= 40 ? 6800 : 8200),
        flotaPx: anchoPantalla >= 901 ? 3 : 2,
        avance: redondearMotor(avance), motor: 'javascript' };
    }
    const largo = Number(d.largo), ancho = Number(d.ancho), alto = Number(d.alto);
    const desperdicio = d.desperdicio === undefined ? 0.05 : Number(d.desperdicio);
    const cementoKgM3 = d.cementoKgM3 === undefined ? 350 : Number(d.cementoKgM3);
    if (!(largo > 0) || !(ancho > 0) || !(alto > 0) ||
        !(desperdicio >= 0 && desperdicio <= 1) || !(cementoKgM3 > 0)) {
      return { ok: false, error: 'Faltan largo, ancho y alto en metros.' };
    }
    const volumen = largo * ancho * alto;
    const volumenPedido = volumen * (1 + desperdicio);
    return { ok: true, motor: 'javascript',
      volumenM3: redondearMotor(volumen),
      volumenPedidoM3: redondearMotor(volumenPedido),
      cementoSacos: redondearMotor(volumenPedido * cementoKgM3 / 42.5),
      arenaM3: redondearMotor(volumenPedido * 0.52),
      gravaM3: redondearMotor(volumenPedido * 0.78),
      aguaLitros: redondearMotor(volumenPedido * 180) };
  }
  function motorEnsayosJS(datos) {
    const d = datos || {};
    const diseno = Number(d.resistenciaDiseno);
    if (!(diseno > 0) || !Array.isArray(d.roturas) || !d.roturas.length) {
      return { ok: false, error: 'Faltan resistenciaDiseno y roturas.' };
    }
    const porEdad = {};
    for (const r of d.roturas) {
      const edad = Number(r && r.edadDias), resistencia = Number(r && r.resistencia);
      if (edad > 0 && resistencia >= 0) (porEdad[edad] = porEdad[edad] || []).push(resistencia);
    }
    const edades = Object.keys(porEdad).map(Number).sort((a, b) => a - b).map((edad) => {
      const valores = porEdad[edad];
      const promedio = valores.reduce((s, v) => s + v, 0) / valores.length;
      return { edadDias: edad, muestras: valores.length,
        promedio: redondearMotor(promedio),
        minimo: redondearMotor(Math.min.apply(null, valores)),
        porcentajeDiseno: Math.round(promedio / diseno * 1000) / 10 };
    });
    if (!edades.length) return { ok: false, error: 'Ninguna rotura trae edadDias y resistencia.' };
    const ultima = edades[edades.length - 1];
    let estado, estimado28Dias = null;
    if (ultima.edadDias >= 28) {
      estado = ultima.promedio >= diseno ? 'cumple' : 'no cumple';
    } else {
      const factor = ultima.edadDias <= 7 ? 0.65 : 0.85;
      estimado28Dias = redondearMotor(ultima.promedio / factor);
      estado = 'en proceso';
    }
    return { ok: true, motor: 'javascript', resistenciaDiseno: diseno,
      edades, estado, estimado28Dias };
  }
  function motorPresupuestoJS(datos) {
    const d = datos || {};
    const partidas = Array.isArray(d.partidas) ? d.partidas : [];
    if (!partidas.length) {
      return { ok: false, error: 'Faltan partidas con cantidad y precioUnitario.' };
    }
    let subtotal = 0;
    for (const p of partidas) {
      const cantidad = Number(p && p.cantidad), precio = Number(p && p.precioUnitario);
      if (!(cantidad >= 0) || !(precio >= 0)) {
        return { ok: false, error: 'Cantidad y precio no pueden ser negativos.' };
      }
      subtotal += cantidad * precio;
    }
    const imp = d.imprevistos === undefined ? 0 : Number(d.imprevistos);
    const itbis = d.itbis === undefined ? 0 : Number(d.itbis);
    const montoImprevistos = subtotal * imp;
    const montoItbis = (subtotal + montoImprevistos) * itbis;
    return { ok: true, motor: 'javascript',
      subtotal: redondearMotor(subtotal),
      imprevistos: redondearMotor(montoImprevistos),
      montoImprevistos: redondearMotor(montoImprevistos),
      itbis: redondearMotor(montoItbis),
      montoItbis: redondearMotor(montoItbis),
      total: redondearMotor(subtotal + montoImprevistos + montoItbis) };
  }
  function limitar(req, clave, maximo) {
    const ip = ipCliente(req);
    const llave = ip + '|' + clave;
    const ahoraMs = Date.now();
    const lista = (golpes.get(llave) || []).filter((t) => ahoraMs - t < 60000);
    lista.push(ahoraMs);
    golpes.set(llave, lista);
    if (golpes.size > 5000) {
      for (const [k, v] of golpes) {
        if (!v.length || ahoraMs - v[v.length - 1] >= 60000) golpes.delete(k);
      }
    }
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
    if (env.SUPABASE_URL || clavePublicaSupabase(env) || claveSecretaSupabase(env)) return validarToken(token);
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
    if (recibida && claveAdminValida(env, recibida)) return { usuario: usuarioAdminEsperado(env) };
    /* La clave admin no se puede probar sin limite: 10 fallos por minuto
       y por IP, igual que el login. Sin esto era fuerza bruta directa. */
    if (recibida) limitar(req, 'admin-clave-fallida', 10);
    throw new ErrorHttp(401, 'Sesion de administrador no valida o vencida.');
  }

  /* Registro de seguridad: entradas, salidas y accesos denegados del
     admin y registros nuevos quedan en la auditoria que ya existe.
     Nunca se guarda ninguna contrasena ni token. */
  async function registrarSeguridad(accion, usuario, resultado) {
    try {
      const registro = {
        id: 'S-' + crypto.randomUUID().slice(0, 8).toUpperCase(),
        time: ahoraCorta(),
        user: texto(usuario || '', 200),
        module: 'Seguridad',
        action: texto(accion, 120),
        detail: texto(accion, 500),
        result: resultado || 'Exitoso'
      };
      await almacen.upsertRecord('nexgile_audit', registro.id, registro, 'privada');
    } catch (e) { /* el registro nunca tumba el acceso */ }
  }

  async function cerrarSesionAdmin(req, res) {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const token = String(req.headers['x-admin-session'] || '').trim() || bearer;
    const sesion = verificarSesionAdmin(env, token);
    if (sesion) {
      await registrarSeguridad('Cierre de sesion de administrador', sesion.usuario);
      await almacen.upsertRecord('nexgile_sesiones_revocadas', hash(token), {
        usuario: sesion.usuario,
        expiraEn: sesion.expiraEn || null,
        cerradaEn: ahora()
      }, 'privada');
    }
    return responder(res, 200, { ok: true, cerrada: !!sesion });
  }

  async function iniciarSesionAdmin(req, res) {
    const cuerpo = await leerJson(req, 64 * 1024);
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
    if (!valido) {
      await registrarSeguridad('Intento de acceso de administrador rechazado', usuario, 'Rechazado');
      throw new ErrorHttp(401, 'Usuario o contrasena incorrectos.');
    }
    if (!codigoTotpValido(env, cuerpo.codigo)) {
      await registrarSeguridad('Segundo factor de administrador rechazado', usuario, 'Rechazado');
      return responder(res, 401, {
        ok: false, requiereCodigo: true,
        error: 'Escribe el codigo de verificacion de 6 digitos.'
      });
    }
    await registrarSeguridad('Inicio de sesion de administrador', usuario);
    const sesion = firmarSesionAdmin(env, usuario, mantener);
    return responder(res, 200, {
      ok: true, token: sesion.token, usuario, expiraEn: sesion.expiraEn
    });
  }


  async function iniciarSesionAdminOauth(req, res) {
    const cuerpo = await leerJson(req, 64 * 1024);
    const acceso = String(cuerpo.access_token || '');
    const mantener = !!cuerpo.mantener;
    if (!acceso) throw new ErrorHttp(400, 'Falta la sesion de Google o Apple.');
    limitar(req, 'admin-login-oauth', 20);
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const anon = clavePublicaSupabase(env);
    if (!url || !anon || !correosAdmin(env).length) {
      throw new ErrorHttp(503, 'El acceso con Google o Apple no esta configurado: falta ADMIN_EMAILS o Supabase.');
    }
    let respuesta;
    try {
      respuesta = await pedirJson(url + '/auth/v1/user', cabecerasSupabase(anon, acceso));
    } catch (e) {
      throw new ErrorHttp(502, 'No se pudo verificar la cuenta con Supabase.');
    }
    const datosUsuario = respuesta.datos || {};
    const correo = String(datosUsuario.email || '').toLowerCase();
    const meta = datosUsuario.app_metadata || {};
    const proveedores = []
      .concat(meta.provider || [], meta.providers || [],
        (Array.isArray(datosUsuario.identities) ? datosUsuario.identities : [])
          .map((identidad) => identidad && identidad.provider))
      .map((proveedor) => String(proveedor || '').toLowerCase());
    const proveedorOAuth = proveedores.includes('google') || proveedores.includes('apple');
    const correoConfirmado = !!(datosUsuario.email_confirmed_at || datosUsuario.confirmed_at);
    if (respuesta.status !== 200 || !correo || !proveedorOAuth || !correoConfirmado) {
      throw new ErrorHttp(401, 'La sesion de Google o Apple no es valida. Inicia sesion de nuevo.');
    }
    if (!correosAdmin(env).includes(correo)) {
      throw new ErrorHttp(403, 'Esa cuenta no esta autorizada para administrar VIGIA.');
    }
    const sesion = firmarSesionAdmin(env, correo, mantener);
    return responder(res, 200, {
      ok: true, token: sesion.token, usuario: correo, expiraEn: sesion.expiraEn
    });
  }

  async function recuperarSesionAdmin(req, res) {
    const cuerpo = await leerJson(req, 64 * 1024);
    const usuario = texto(cuerpo.usuario, 160).trim();
    if (!usuario) throw new ErrorHttp(400, 'Escribe primero tu usuario administrador.');
    limitar(req, 'admin-recuperar:' + usuario.toLowerCase(), 5);
    await recuperarAdminSupabase(env, usuario);
    return responder(res, 200, {
      ok: true,
      mensaje: 'Si el correo está autorizado, recibirás el enlace de recuperación.'
    });
  }


  /* Puente admin <-> app movil separada (vigia-proyecto-1).
     La movil guarda en la tabla vigia_records (collection/id/data/owner_id)
     las colecciones projects, bitacora y notificaciones, y espeja la
     bitacora como nexgile_documents en esa misma tabla. El admin guarda en
     nexgile_records. Sin este puente, listar projects/bitacora/
     notificaciones caia en "Coleccion no permitida" y la campana del admin
     nunca veia nada de la movil. Solo lectura para projects/bitacora;
     notificaciones si se puede crear/borrar desde el admin. */
  const COLECCIONES_MOVIL_ADMIN = new Set(['projects', 'bitacora', 'notificaciones']);
  const COLECCIONES_ESPEJO_MOVIL = new Set([
    'nexgile_documents', 'nexgile_gps', 'nexgile_mensajes', 'nexgile_anuncios'
  ]);
  /* 4.12.118UI: el puente NO baja el data completo. Las obras y la
     bitacora de la movil traen fotos en base64 dentro del registro;
     pedir 20000 registros completos pasaba de 8 MB, la respuesta se
     cortaba y el admin se quedaba en negro esperando. Ahora se piden
     solo los campos que el admin pinta, con tope de registros. */
  const CAMPOS_MOVIL_ADMIN = {
    projects: ['id', 'name', 'nombre', 'client', 'cliente', 'region', 'location',
      'ubicacion', 'progress', 'avance', 'budget', 'presupuesto', 'spent',
      'gastado', 'status', 'estado', 'start', 'date', 'fecha', 'creadoEn',
      'descripcion', 'description', 'tipo', 'type', 'manager', 'responsable',
      'ownerCorreo', 'vigia'],
    bitacora: ['id', 'title', 'titulo', 'name', 'nombre', 'project', 'projectId',
      'obra', 'obraId', 'tipo', 'type', 'fecha', 'date', 'estado', 'status',
      'descripcion', 'description', 'ownerCorreo', 'creadoEn'],
    notificaciones: ['id', 'title', 'titulo', 'name', 'detalle', 'detail',
      'descripcion', 'fecha', 'date', 'creadoEn', 'destino', 'tipo', 'type',
      'project', 'projectId', 'leida'],
    nexgile_documents: ['id', 'name', 'nombre', 'type', 'tipo', 'status',
      'estado', 'project', 'projectId', 'projectName', 'date', 'fecha',
      'ownerId', 'ownerCorreo', 'creadoEn'],
    nexgile_gps: ['id', 'project', 'projectId', 'name', 'lat', 'lng',
      'latitude', 'longitude', 'latitud', 'longitud', 'fecha', 'date', 'creadoEn']
  };
  function limpiarValorMovil(valor) {
    if (typeof valor === 'string') {
      return (valor.startsWith('data:') && valor.length > 200000) ? '' : valor;
    }
    if (Array.isArray(valor)) return valor.map(limpiarValorMovil);
    if (!esObjeto(valor)) return valor;
    const v = {};
    for (const campo of Object.keys(valor)) v[campo] = limpiarValorMovil(valor[campo]);
    return v;
  }
  async function registrosMovil(coleccion, limite, id) {
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const clave = claveSecretaSupabase(env);
    if (!url || !clave) return [];
    const campos = CAMPOS_MOVIL_ADMIN[coleccion] || null;
    const seleccion = campos
      ? 'id,owner_id,' + campos.map((c) => c + ':data->' + c).join(',')
      : 'id,data,owner_id';
    const tope = coleccion === 'projects' ? 500 : 300;
    const limiteFinal = Math.max(1, Math.min(tope, numero(limite, tope)));
    let ruta = url + '/rest/v1/vigia_records?collection=eq.' +
      encodeURIComponent(coleccion) + '&select=' + seleccion +
      '&limit=' + limiteFinal;
    if (id) ruta += '&id=eq.' + encodeURIComponent(id);
    let r;
    try {
      r = await pedirBinario(ruta, cabecerasSupabase(clave), { method: 'GET' });
    } catch (e) {
      console.error('puente movil listar', coleccion, e.message);
      return [];
    }
    if (r.status < 200 || r.status >= 300) {
      console.error('puente movil listar', coleccion, r.status,
        r.buffer.toString('utf8').slice(0, 200));
      return [];
    }
    let filas = [];
    try { filas = JSON.parse(r.buffer.toString('utf8')); } catch (e) { filas = []; }
    return (Array.isArray(filas) ? filas : []).map((f) => {
      let valor;
      if (campos) {
        valor = {};
        for (const campo of campos) {
          if (f[campo] != null) valor[campo] = f[campo];
        }
      } else {
        valor = limpiarValorMovil(f.data) || {};
      }
      valor.id = valor.id || f.id;
      if (f.owner_id && !valor.ownerId) valor.ownerId = f.owner_id;
      return {
        id: f.id, value: valor, origen: 'movil',
        updated_at: valor.fecha || valor.date || valor.creadoEn || valor.updated_at || ''
      };
    });
  }
  async function duenoAdminMovil(correo) {
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const clave = claveSecretaSupabase(env);
    const correoLimpio = texto(correo, 200).trim().toLowerCase();
    if (!url || !clave || correoLimpio.indexOf('@') < 0) return 'admin';
    try {
      const r = await pedirBinario(
        url + '/rest/v1/vigia_users?correo=eq.' + encodeURIComponent(correoLimpio) +
          '&select=id&limit=1',
        cabecerasSupabase(clave), { method: 'GET' });
      const filas = JSON.parse(r.buffer.toString('utf8'));
      if (Array.isArray(filas) && filas[0] && filas[0].id) return String(filas[0].id);
    } catch (e) { /* se usa el dueno generico */ }
    return 'admin';
  }
  async function espejoMovil(coleccion, id, valor, correoAdmin, borrar) {
    const url = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
    const clave = claveSecretaSupabase(env);
    if (!url || !clave || !id) return;
    const cabeceras = Object.assign(cabecerasSupabase(clave), {
      Prefer: 'resolution=merge-duplicates,return=minimal'
    });
    if (borrar) {
      await pedirBinario(
        url + '/rest/v1/vigia_records?collection=eq.' + encodeURIComponent(coleccion) +
          '&id=eq.' + encodeURIComponent(id),
        cabeceras, { method: 'DELETE' });
      return;
    }
    const dueno = await duenoAdminMovil(correoAdmin);
    const r = await pedirBinario(
      url + '/rest/v1/vigia_records?on_conflict=collection,id', cabeceras, {
        method: 'POST', contentType: 'application/json',
        body: JSON.stringify({
          collection: coleccion, id: String(id), owner_id: dueno,
          data: Object.assign({}, valor, { id: String(id) })
        })
      });
    if (r.status < 200 || r.status >= 300) {
      console.error('puente movil espejo', coleccion, r.status,
        r.buffer.toString('utf8').slice(0, 200));
    }
  }

  async function accionesAdmin(req, res) {
    const sesionAdmin = await exigirAdmin(req);
    const crudo = await leerJson(req);
    // El panel admin manda {action, args:{collection,id,value}} y la prueba
    // manda los campos sueltos: se aceptan las dos formas.
    const cuerpo = Object.assign({}, esObjeto(crudo.args) ? crudo.args : {}, crudo);
    const accion = String(cuerpo.action || '');
    const coleccion = String(cuerpo.collection || '');
    const esMovil = COLECCIONES_MOVIL_ADMIN.has(coleccion);
    if ((!esMovil && !/^nexgile_[a-z_]+$/.test(coleccion)) || COLECCIONES_PROTEGIDAS.has(coleccion)) throw new ErrorHttp(400, 'Coleccion no permitida: ' + coleccion);
    if (accion === 'records.list') {
      const limite = Math.max(1, Math.min(20000, numero(cuerpo.limit, 1000)));
      if (esMovil) {
        const recordsMovil = await registrosMovil(coleccion, limite);
        return responder(res, 200, { records: recordsMovil, data: { records: recordsMovil } });
      }
      let records = await almacen.listRecords(coleccion, limite);
      if (COLECCIONES_ESPEJO_MOVIL.has(coleccion)) {
        const espejo = await registrosMovil(coleccion, limite).catch(() => []);
        if (espejo.length) {
          const vistos = new Set(records.map((r) => String(r && r.id)));
          records = records.concat(espejo.filter((r) => !vistos.has(String(r.id))));
        }
      }
      if (coleccion === 'nexgile_documents') {
        const conBinario = records.filter((registro) =>
          registro && esObjeto(registro.value) && esArchivoEnEstado(registro.value.src));
        await enLotes(conBinario, 4, async (registro) => {
          const limpio = await extraerArchivoDeDocumento(almacen, env, registro);
          const indice = records.indexOf(registro);
          if (indice >= 0) records[indice] = limpio;
        });
      }
      return responder(res, 200, { records, data: { records } });
    }
    if (accion === 'records.get') {
      if (esMovil) {
        const encontrados = await registrosMovil(coleccion, 1, String(cuerpo.id || ''));
        if (!encontrados.length) throw new ErrorHttp(404, 'Registro no encontrado.');
        return responder(res, 200, Object.assign({}, encontrados[0], { data: encontrados[0] }));
      }
      const registro = await almacen.getRecord(coleccion, String(cuerpo.id || ''));
      if (!registro) throw new ErrorHttp(404, 'Registro no encontrado.');
      return responder(res, 200, Object.assign({}, registro, { data: registro }));
    }
    if (accion === 'records.create' || accion === 'records.replace' || accion === 'records.put') {
      if (esMovil && coleccion !== 'notificaciones') {
        throw new ErrorHttp(403, 'La coleccion ' + coleccion + ' de la movil es de solo lectura en el admin.');
      }
      let valor = cuerpo.value;
      if (!esObjeto(valor)) throw new ErrorHttp(400, 'value debe ser un objeto.');
      let id = String(cuerpo.id || valor.id || '');
      if (!id) id = COLECCIONES_SINGLETON.has(coleccion) ? 'main' : 'rec-' + crypto.randomUUID();
      valor = Object.assign({}, valor, { id });
      const previo = await almacen.getRecord(coleccion, id);
      if (coleccion === 'nexgile_anuncios') valor = limpiarAnuncio(valor, id, previo);
      if (coleccion === 'nexgile_mensajes') valor = limpiarMensaje(valor, id, previo);
      if (coleccion === 'nexgile_actualizacion_software') valor = limpiarActualizacionSoftware(valor);
      let registro;
      if (coleccion === 'nexgile_documents' && esArchivoEnEstado(valor.src)) {
        if (!(valor.vigia && valor.vigia.usuarioId) && valor.project) {
          const proyectoDoc = await almacen.getRecord('nexgile_projects', String(valor.project));
          if (proyectoDoc && proyectoDoc.value && proyectoDoc.value.vigia &&
              proyectoDoc.value.vigia.usuarioId) {
            valor = Object.assign({}, valor, { vigia: Object.assign({}, proyectoDoc.value.vigia) });
          }
        }
        registro = await extraerArchivoDeDocumento(almacen, env, {
          id, value: valor, origen: (previo && previo.origen) || 'privada'
        });
        valor = registro.value;
      } else if (coleccion === 'nexgile_anuncios' && esArchivoSoportado(valor.imagen)) {
        const guardada = await guardarArchivo(almacen, env, { id: 'admin' }, {
          clave: 'anuncio:' + id + ':' + hash(valor.imagen).slice(0, 16),
          obraId: '', nombre: valor.titulo || 'Anuncio', datos: valor.imagen
        });
        valor = Object.assign({}, valor, { imagen: guardada.url });
        registro = await almacen.upsertRecord(coleccion, id, valor, 'privada');
      } else {
        registro = await almacen.upsertRecord(coleccion, id, valor, 'privada');
      }
      await sincronizarPrivadaAPublica(
        almacen, coleccion, accion === 'records.create' ? 'create' : 'replace', previo, valor
      ).catch((e) => console.error('sync privada->publica:', e.message));
      if (coleccion === 'nexgile_mensajes' || coleccion === 'nexgile_anuncios' ||
          coleccion === 'notificaciones') {
        await espejoMovil(coleccion, id, valor, sesionAdmin.usuario, false)
          .catch((e) => console.error('puente movil espejo:', e.message));
      }
      if (coleccion === 'nexgile_anuncios' && typeof emitirEvento === 'function') emitirEvento('anuncios');
      if (coleccion === 'nexgile_mensajes' && typeof emitirEvento === 'function') emitirEvento('mensajes');
      if (coleccion !== 'nexgile_audit') {
        const auditId = 'AUD-' + crypto.randomUUID();
        await almacen.upsertRecord('nexgile_audit', auditId, {
          id: auditId, action: (previo ? 'Editar ' : 'Crear ') + coleccion.replace('nexgile_', ''),
          module: 'VIGIA ADMIN', detail: texto(valor.name || valor.title || valor.titulo || valor.email || id, 200),
          by: texto(sesionAdmin.usuario || 'admin', 160), time: ahora()
        }, 'privada').catch(() => {});
      }
      return responder(res, accion === 'records.create' ? 201 : 200, Object.assign({}, registro, { data: registro }));
    }
    if (accion === 'records.delete') {
      const id = String(cuerpo.id || '');
      if (esMovil && coleccion !== 'notificaciones') {
        throw new ErrorHttp(403, 'La coleccion ' + coleccion + ' de la movil es de solo lectura en el admin.');
      }
      const previo = esMovil ? null : await almacen.deleteRecord(coleccion, id);
      if (coleccion === 'nexgile_mensajes' || coleccion === 'nexgile_anuncios' ||
          coleccion === 'notificaciones') {
        await espejoMovil(coleccion, id, null, sesionAdmin.usuario, true)
          .catch((e) => console.error('puente movil borrar espejo:', e.message));
      }
      if (previo) {
        await sincronizarPrivadaAPublica(almacen, coleccion, 'delete', previo, null)
          .catch((e) => console.error('sync privada->publica:', e.message));
      if (coleccion === 'nexgile_anuncios' && typeof emitirEvento === 'function') emitirEvento('anuncios');
      if (coleccion === 'nexgile_mensajes' && typeof emitirEvento === 'function') emitirEvento('mensajes');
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


  async function rutaMotor(req, res, ruta) {
    await usuarioPublico(req);
    limitar(req, 'motor', 60);
    const datos = await leerJson(req);
    if (ruta === '/api/motor/presupuesto') {
      try {
        return responder(res, 200, await ejecutarMotor(
          process.env.JAVA_BIN || 'java', [RUTA_MOTOR_JAVA], datos, 'Java'));
      } catch (e) { return responder(res, 200, motorPresupuestoJS(datos)); }
    }
    if (ruta === '/api/motor/cubicacion' || ruta === '/api/motor/ribbon') {
      if (fs.existsSync(RUTA_MOTOR_CPP)) {
        try {
          return responder(res, 200, await ejecutarMotor(
            RUTA_MOTOR_CPP, [], datos, 'C++'));
        } catch (e) { /* sigue el respaldo JavaScript */ }
      }
      return responder(res, 200, motorCubicacionJS(datos));
    }
    try {
      return responder(res, 200, await ejecutarMotor(
        process.env.PYTHON_BIN || 'python3', [RUTA_MOTOR_PYTHON], datos, 'Python'));
    } catch (e) { return responder(res, 200, motorEnsayosJS(datos)); }
  }

  const servidor = http.createServer(async (req, res) => {
    try {
      res.__aceptaGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
      const protoPeticion = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
      res.__esHttps = protoPeticion === 'https' || !!(req.socket && req.socket.encrypted);
      /* Certificado SSL de Render: si llega por http detras del proxy,
         se manda a https. En local no se toca nada. */
      const hostPeticion = String(req.headers.host || '').trim();
      const esHostLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(hostPeticion);
      if (protoPeticion === 'http' && hostPeticion && !esHostLocal &&
          (env.RENDER || String(env.VIGIA_FORZAR_HTTPS || '').toLowerCase() === 'true')) {
        res.writeHead(308, { Location: 'https://' + hostPeticion + req.url });
        res.end();
        return;
      }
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
      if (ruta === '/api/version' && req.method === 'GET') {
        /* Ligera y sin cache: la publica y el admin la revisan al abrir,
           al volver a la app y cada pocos minutos. Al subir una version
           nueva a Render, aparece el aviso para actualizar sin borrar
           sesion ni datos. */
        const registroAct = await almacen.getRecord('nexgile_actualizacion_software', 'main')
          .catch(() => null);
        const actSoft = registroAct && esObjeto(registroAct.value) ? registroAct.value : {};
        const referencia = String(req.headers.referer || req.headers.referrer || '');
        const desdeAdmin = /(?:^|\/)(?:admin|privada)(?:[/?#]|$)|02-Privada/i.test(referencia);
        return responder(res, 200, {
          ok: true,
          version: desdeAdmin ? versionAdminServida() : versionAppServida(),
          versionPublica: versionAppServida(),
          versionAdmin: versionAdminServida(),
          novedades: texto(actSoft.novedades, 600).trim() || novedadesAppServida(),
          avisoActivo: actSoft.avisoActivo !== false,
          obligatoria: actSoft.obligatoria !== false,
          versionMinima: texto(actSoft.versionMinima, 20) || versionAppServida(),
          backend: VERSION,
          actualizacion: 'automatica', hora: ahora()
        }, { 'Cache-Control': 'no-store' });
      }
      if (ruta.indexOf('/api/mobile/') === 0) {
        return manejarVigiaMobile(req, res);
      }
      if (!estadoArranque.listo && ruta.indexOf('/api/') === 0 &&
          ruta !== '/api/salud' && ruta !== '/api/version') {
        /* Anti-502: la app y la salud responden desde el primer
           segundo; la API espera a que la base conecte y lo dice
           en JSON en vez de tumbar el servidor. */
        return responder(res, 503, {
          error: 'La base de datos esta conectando. Reintenta en unos segundos.',
          conectando: true
        }, { 'Retry-After': '10' });
      }
      if ((ruta === '/api/motor/presupuesto'
          || ruta === '/api/motor/cubicacion'
          || ruta === '/api/motor/ribbon'
          || ruta === '/api/motor/ensayos') && req.method === 'POST') {
        return await rutaMotor(req, res, ruta);
      }
      if (ruta === '/api/gps/buscar' && req.method === 'GET') {
        limitar(req, 'gps-buscar', 120);
        const q = texto(url.searchParams.get('q'), 120).trim();
        if (q.length < 3) return responder(res, 200, []);
        const lat = Number(url.searchParams.get('lat'));
        const lon = Number(url.searchParams.get('lon'));
        return responder(res, 200, await buscarCallesGps(q,
          Number.isFinite(lat) ? lat : NaN, Number.isFinite(lon) ? lon : NaN));
      }
      if (ruta === '/api/gps/direccion' && req.method === 'GET') {
        limitar(req, 'gps-direccion', 120);
        const lat = Number(url.searchParams.get('lat'));
        const lon = Number(url.searchParams.get('lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          throw new ErrorHttp(400, 'Coordenadas no validas.');
        }
        return responder(res, 200, await direccionGps(lat, lon));
      }
      if (ruta === '/api/registro' && req.method === 'POST') {
        /* Registro por el backend: crea la cuenta confirmada en Supabase
           y devuelve la sesion. Sin esperar correo de confirmacion. */
        if (String(env.VIGIA_REGISTRO_ABIERTO || '').toLowerCase() === 'false') {
          throw new ErrorHttp(403, 'El registro esta cerrado por ahora. Si ya tienes cuenta, inicia sesion.');
        }
        limitar(req, 'registro', 12);
        const cuerpo = await leerJson(req, 64 * 1024);
        const correo = texto(cuerpo.email, 200).trim().toLowerCase();
        const contrasena = String(cuerpo.password || '');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
          throw new ErrorHttp(400, 'Escribe un correo completo y valido.');
        }
        if (contrasena.length < 8 || !/[A-Za-z]/.test(contrasena) || !/[0-9]/.test(contrasena)) {
          throw new ErrorHttp(400, 'Crea una contrasena segura: al menos 8 caracteres, con letras y numeros.');
        }
        limitar(req, 'registro:' + correo, 6);
        const cuentaNueva = await registrarUsuarioSupabase(env, correo, contrasena);
        await registrarSeguridad('Registro de usuario nuevo', correo);
        if (typeof emitirEvento === 'function') emitirEvento('usuarios');
        return responder(res, 200, cuentaNueva);
      }
      if (ruta === '/api/presencia/ingeniero' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'presencia-ingeniero:' + usuario.id, 240);
        const cuerpo = await leerJson(req);
        const sesionId = texto(cuerpo && cuerpo.sesionId, 80)
          .replace(/[^A-Za-z0-9_-]/g, '');
        if (sesionId.length < 8) throw new ErrorHttp(400, 'Falta la sesion.');
        const estadoPresencia = ['activo', 'oculto', 'cerrado']
          .includes(cuerpo && cuerpo.estado) ? cuerpo.estado : 'activo';
        await almacen.putPresencia({
          id: 'pi' + hash(usuario.id + '|' + sesionId).slice(0, 24),
          enlaceId: 'ingeniero', usuarioId: usuario.id,
          obraId: texto(cuerpo && cuerpo.obraId, 120), sesionId,
          estado: estadoPresencia, duenoSlug: '', ruta: 'publica',
          idioma: texto(cuerpo && cuerpo.idioma, 30),
          plataforma: texto(cuerpo && cuerpo.plataforma, 60),
          pantalla: texto(cuerpo && cuerpo.pantalla, 30),
          zonaHoraria: texto(cuerpo && cuerpo.zonaHoraria, 60),
          ipHash: hash(ipCliente(req)).slice(0, 24),
          userAgent: texto(req.headers['user-agent'], 240),
          creadoEn: ahora(), ultimoLatido: ahora()
        });
        return responder(res, 200, { ok: true },
          { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/admin/presencia' && req.method === 'GET') {
        await exigirAdmin(req);
        const lista = almacen.listPresencias
          ? await almacen.listPresencias({ limite: 500 }).catch(() => []) : [];
        const estados = {};
        const ahoraMs = Date.now();
        const presencias = [];
        for (const p of lista) {
          if (!(p.usuarioId in estados)) {
            estados[p.usuarioId] = await almacen.getEstado(p.usuarioId)
              .catch(() => null);
          }
          const guardado = estados[p.usuarioId];
          const estado = guardado && guardado.estado ? guardado.estado : {};
          const perfil = perfilDueno(estado);
          const obra = Array.isArray(estado.obras)
            ? estado.obras.find((o) => o && String(o.id) === String(p.obraId))
            : null;
          const latido = Date.parse(p.ultimoLatido || '');
          presencias.push({
            usuarioId: p.usuarioId,
            tipo: p.enlaceId === 'ingeniero' ? 'ingeniero' : 'cliente',
            nombre: perfil.nombre || perfil.empresa || '',
            ingeniero: (guardado && guardado.email) || perfil.nombre || '',
            obra: obra ? (obra.name || 'Obra') : (p.obraId || ''),
            cliente: obra ? (obra.cliente || obra.client || '') : '',
            estado: p.estado || '', plataforma: p.plataforma || '',
            pantalla: p.pantalla || '', idioma: p.idioma || '',
            ultimoLatido: p.ultimoLatido || '',
            enVivo: p.estado !== 'cerrado' && Number.isFinite(latido) &&
              ahoraMs - latido <= 120000
          });
        }
        return responder(res, 200, {
          ok: true, presencias,
          enVivo: presencias.filter((p) => p.enVivo).length
        });
      }
      if (ruta === '/api/admin/usuarios' && req.method === 'GET') {
        await exigirAdmin(req);
        const estados = await almacen.listEstados();
        const enlaces = await almacen.listEnlacesTodos().catch(() => []);
        const presencias = almacen.listPresencias
          ? await almacen.listPresencias({ limite: 500 }).catch(() => []) : [];
        const ahoraMs = Date.now();
        const usuarios = [];
        for (const guardado of estados) {
          const estado = guardado && guardado.estado ? guardado.estado : {};
          const perfil = perfilDueno(estado);
          const acceso = await accesoCliente(almacen, {
            id: guardado.usuarioId, email: guardado.email || '',
            nombre: perfil.nombre || ''
          }, false).catch(() => null);
          usuarios.push({
            usuarioId: guardado.usuarioId,
            email: guardado.email || '',
            nombre: perfil.nombre || perfil.empresa || '',
            plan: acceso ? acceso.plan : '',
            vencimiento: acceso ? acceso.vencimiento : '',
            suspendido: !!(acceso && acceso.suspendido),
            obras: Array.isArray(estado.obras)
              ? estado.obras.filter((o) => o && !o.archivada).length : 0,
            enlacesVigentes: enlaces.filter((e) =>
              e.usuarioId === guardado.usuarioId && !e.revocado).length,
            clientesEnVivo: presencias.filter((p) =>
              p.usuarioId === guardado.usuarioId &&
              p.enlaceId !== 'ingeniero' && p.estado !== 'cerrado' &&
              ahoraMs - Date.parse(p.ultimoLatido || '') <= 120000).length,
            ingenieroEnVivo: presencias.some((p) =>
              p.usuarioId === guardado.usuarioId &&
              p.enlaceId === 'ingeniero' && p.estado !== 'cerrado' &&
              ahoraMs - Date.parse(p.ultimoLatido || '') <= 120000),
            actualizadoEn: guardado.actualizadoEn || ''
          });
        }
        usuarios.sort((a, b) =>
          String(b.actualizadoEn).localeCompare(String(a.actualizadoEn)));
        return responder(res, 200, { ok: true, usuarios });
      }
      if (ruta === '/api/admin/usuarios/estado' && req.method === 'POST') {
        await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const usuarioId = texto(cuerpo && cuerpo.usuarioId, 160);
        if (!usuarioId) throw new ErrorHttp(400, 'Falta el usuario.');
        const suspendido = !!(cuerpo && cuerpo.suspendido);
        const clienteId = idCorto('CL', usuarioId);
        const previo = await almacen.getRecord('nexgile_clients', clienteId);
        const guardado = await almacen.getEstado(usuarioId).catch(() => null);
        const cliente = Object.assign({}, previo ? previo.value : {}, {
          id: clienteId,
          email: (previo && previo.value && previo.value.email) ||
            (guardado && guardado.email) || '',
          status: suspendido ? 'Suspendido' : 'Activo',
          vigia: Object.assign({},
            (previo && previo.value && previo.value.vigia) || {},
            { usuarioId })
        });
        await almacen.upsertRecord('nexgile_clients', clienteId, cliente,
          'privada');
        return responder(res, 200, { ok: true, suspendido });
      }
      if (ruta === '/api/admin/enlaces' && req.method === 'GET') {
        await exigirAdmin(req);
        const todos = await almacen.listEnlacesTodos();
        const estados = {};
        const enlaces = [];
        for (const e of todos) {
          if (!(e.usuarioId in estados)) {
            estados[e.usuarioId] = await almacen.getEstado(e.usuarioId)
              .catch(() => null);
          }
          const guardado = estados[e.usuarioId];
          const estado = guardado && guardado.estado ? guardado.estado : {};
          const perfil = perfilDueno(estado);
          const obra = Array.isArray(estado.obras)
            ? estado.obras.find((o) => o && String(o.id) === String(e.obraId))
            : null;
          enlaces.push({
            id: e.id, usuarioId: e.usuarioId,
            ingeniero: (guardado && guardado.email) || perfil.nombre || '',
            obraId: e.obraId,
            obra: obra ? (obra.name || 'Obra') :
              (e.obraId === 'auto' ? 'Link automatico de la cuenta' :
                (e.obraId === 'todas' ? 'Todas las obras' :
                  (e.obraId === 'cliente' ? 'Obras del cliente' : e.obraId))),
            cliente: e.nombreCliente || (obra && (obra.cliente || obra.client)) || '',
            nombreCliente: e.nombreCliente || '', slug: e.slug || '',
            creadoEn: e.creadoEn || '', ultimoUso: e.ultimoUso || null,
            vigente: !e.revocado
          });
        }
        enlaces.sort((a, b) =>
          String(b.creadoEn).localeCompare(String(a.creadoEn)));
        return responder(res, 200, { ok: true, enlaces });
      }
      if (ruta === '/api/admin/enlaces/revocar' && req.method === 'POST') {
        await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const ok = await almacen.revocarEnlace(
          texto(cuerpo && cuerpo.usuarioId, 160),
          texto(cuerpo && cuerpo.id, 80));
        if (!ok) throw new ErrorHttp(404, 'Ese enlace no existe.');
        return responder(res, 200, { ok: true });
      }
      if (ruta === '/api/admin/salud' && req.method === 'GET') {
        const sesion = await exigirAdmin(req);
        let anunciosActivosSalud = 0;
        try {
          const filasAnuncios = await almacen.listRecords('nexgile_anuncios', 500);
          const hoySalud = ahora().slice(0, 10);
          anunciosActivosSalud = filasAnuncios.filter((f) => {
            const v = (f && f.value) || {};
            return v.activo !== false && (!v.inicio || v.inicio <= hoySalud) &&
              (!v.fin || v.fin >= hoySalud);
          }).length;
        } catch (e) { anunciosActivosSalud = 0; }
        let supabaseHostSalud = '';
        try { supabaseHostSalud = new URL(env.SUPABASE_URL || '').hostname; } catch (e) {}
        const descBdSalud = (almacen.descripcion && typeof almacen.descripcion === 'object')
          ? almacen.descripcion : {};
        return responder(res, 200, {
          ok: true, servicio: 'Nexgile + VIGIA', version: VERSION,
          usuario: sesion.usuario, rol: 'Administrador',
          seguridad: {
            autenticacion: true,
            autorizacionRoles: true,
            proteccionDatos: true,
            https: !!res.__esHttps
          },
          entorno: env.NODE_ENV || 'development',
          horaServidor: ahora(),
          ipAdmin: ipCliente(req),
          ipProxy: !!String(req.headers['x-forwarded-for'] || '').trim(),
          puerto: numero(env.PORT, 3000),
          host: String(req.headers.host || ''),
          protocolo: res.__esHttps ? 'https' : 'http',
          supabaseHost: supabaseHostSalud,
          baseDatosHost: descBdSalud.host || '',
          baseDatosPuerto: descBdSalud.puerto || '',
          anunciosActivos: anunciosActivosSalud,
          zonaHoraria: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
          node: process.version,
          /* Solo estado de cada llave, nunca su valor. */
          llavesApi: {
            DATABASE_URL: !!env.DATABASE_URL,
            SUPABASE_URL: !!env.SUPABASE_URL,
            SUPABASE_ANON_KEY: !!clavePublicaSupabase(env),
            SUPABASE_SERVICE_ROLE_KEY: !!configStorage(env),
            ADMIN_PASSWORD: !!claveAdminEsperada(env),
            ADMIN_SESSION_SECRET: !!env.ADMIN_SESSION_SECRET,
            PAYPAL_CLIENT_ID: !!env.PAYPAL_CLIENT_ID,
            PAYPAL_CLIENT_SECRET: !!env.PAYPAL_CLIENT_SECRET,
            PAYPAL_WEBHOOK_ID: !!env.PAYPAL_WEBHOOK_ID
          },
          baseDatos: almacen.tipo,
          baseDatosDetalle: almacen.descripcion || null,
          supabaseConfigurado: !!(env.SUPABASE_URL && clavePublicaSupabase(env)),
          supabaseStorageConfigurado: supabaseStorageConfigurado(env),
          supabaseStorageBucket: configStorage(env) ? configStorage(env).bucket : '',
          adminConfigurado: adminConfigurado(env),
          paypalConfigurado: paypalConfigurado(env),
          paypalModo: paypalModo(env, null),
          registroAbierto: String(env.VIGIA_REGISTRO_ABIERTO || '').toLowerCase() !== 'false',
          respaldoAutomatico: String(env.RESPALDO_AUTOMATICO || '').toLowerCase() !== 'false',
          hora: ahora()
        });
      }
      if (ruta === '/api/admin/pagos/transferencia/resolver' && req.method === 'POST') {
        const sesionAdmin = await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const pagoId = texto(cuerpo.pagoId, 80).trim();
        const decision = String(cuerpo.decision || '').toLowerCase();
        if (!pagoId || !['aprobar', 'rechazar'].includes(decision)) {
          throw new ErrorHttp(400, 'Falta el pago o la decision (aprobar/rechazar).');
        }
        const registro = await almacen.getRecord('nexgile_payments', pagoId);
        if (!registro) throw new ErrorHttp(404, 'Ese pago no existe.');
        const pago = registro.value;
        if (!/transferencia/i.test(String(pago.proveedor || ''))) {
          throw new ErrorHttp(400, 'Ese pago no es una transferencia bancaria.');
        }
        if (pago.estado === 'Completado') {
          if (decision === 'rechazar') {
            throw new ErrorHttp(409, 'Esa transferencia ya fue aprobada y completada.');
          }
          const vencimientoYa = await activarAlquilerPagado(
            almacen, pago, null, 'Transferencia bancaria', '');
          return responder(res, 200, {
            ok: true, yaEstaba: true, pago,
            alquiler: { plan: pago.plan, estado: 'Activo', vencimiento: vencimientoYa }
          });
        }
        if (decision === 'rechazar') {
          const rechazado = Object.assign({}, pago, {
            estado: 'Rechazado', resueltoEn: ahora(),
            resueltoPor: texto(sesionAdmin.usuario || 'admin', 120)
          });
          await almacen.upsertRecord('nexgile_payments', pagoId, rechazado, 'privada');
          return responder(res, 200, { ok: true, pago: rechazado });
        }
        if (!/pendiente/i.test(String(pago.estado || ''))) {
          throw new ErrorHttp(409, 'Esa transferencia ya fue resuelta: ' + pago.estado);
        }
        const pagoCompleto = Object.assign({}, pago, {
          estado: 'Completado', completadoEn: ahora(),
          resueltoPor: texto(sesionAdmin.usuario || 'admin', 120)
        });
        await almacen.upsertRecord('nexgile_payments', pagoId, pagoCompleto, 'privada');
        const nuevoVencimiento = await activarAlquilerPagado(
          almacen, pagoCompleto, null, 'Transferencia bancaria', '');
        const auditId = 'AUD-' + crypto.randomUUID();
        await almacen.upsertRecord('nexgile_audit', auditId, {
          id: auditId, action: 'Transferencia aprobada', module: 'Pagos',
          detail: pago.plan + ' · RD$' + numero(pago.monto, 0).toFixed(2) +
            ' · ' + (pago.email || pago.nombre || pago.clienteId),
          by: texto(sesionAdmin.usuario || 'admin', 160), time: ahora()
        }, 'privada').catch(() => {});
        return responder(res, 200, {
          ok: true, pago: pagoCompleto,
          alquiler: { plan: pago.plan, estado: 'Activo', vencimiento: nuevoVencimiento }
        });
      }
      if (ruta === '/api/admin/historial' && req.method === 'GET') {
        await exigirAdmin(req);
        const email = texto(url.searchParams.get('email'), 200).trim().toLowerCase();
        let usuarioId = texto(url.searchParams.get('usuarioId'), 200).trim();
        let actual = null;
        if (!usuarioId && email && almacen.buscarEstadoPorEmail) {
          actual = await almacen.buscarEstadoPorEmail(email).catch(() => null);
          if (actual) usuarioId = actual.usuarioId;
        }
        let historial = usuarioId && almacen.listHistorialEstados
          ? await almacen.listHistorialEstados(usuarioId, MAX_HISTORIAL_ESTADO)
          : [];
        if (!historial.length && email && almacen.listHistorialPorEmail) {
          historial = await almacen.listHistorialPorEmail(email, MAX_HISTORIAL_ESTADO);
          if (!usuarioId && historial.length) usuarioId = historial[0].usuarioId;
        }
        if (usuarioId && !actual) {
          actual = await almacen.getEstado(usuarioId).catch(() => null);
        }
        return responder(res, 200, {
          ok: true, usuarioId: usuarioId || '',
          email: (actual && actual.email) || email,
          actual: actual ? {
            version: actual.version, actualizadoEn: actual.actualizadoEn,
            conteo: conteoProtegido(actual.estado)
          } : null,
          historial: historial.map((h) => ({
            id: String(h.id), version: h.version, motivo: h.motivo,
            creadoEn: h.creadoEn, conteo: conteoProtegido(h.estado)
          }))
        });
      }
      if (ruta === '/api/admin/historial/restaurar' && req.method === 'POST') {
        await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const email = texto(cuerpo && cuerpo.email, 200).trim().toLowerCase();
        let usuarioId = texto(cuerpo && cuerpo.usuarioId, 200).trim();
        const historialId = texto(cuerpo && cuerpo.id, 120).trim();
        if (!historialId) throw new ErrorHttp(400, 'Falta la version del historial a restaurar.');
        if (!usuarioId && email && almacen.buscarEstadoPorEmail) {
          const encontrado = await almacen.buscarEstadoPorEmail(email).catch(() => null);
          if (encontrado) usuarioId = encontrado.usuarioId;
        }
        if (!usuarioId && email && almacen.listHistorialPorEmail) {
          const lista = await almacen.listHistorialPorEmail(email, MAX_HISTORIAL_ESTADO);
          const elegido = lista.find((h) => String(h.id) === historialId);
          if (elegido) usuarioId = elegido.usuarioId;
        }
        if (!usuarioId || !almacen.restaurarHistorialEstado) {
          throw new ErrorHttp(404, 'No se encontro ese cliente en el historial.');
        }
        const restaurado = await almacen.restaurarHistorialEstado(usuarioId, historialId);
        if (!restaurado) throw new ErrorHttp(404, 'Esa version ya no esta en el historial.');
        await sincronizarPublicaAPrivada(almacen,
          { id: usuarioId, email: restaurado.email || email }, restaurado.estado)
          .catch((e) => console.error('sync tras restaurar historial:', e.message));
        return responder(res, 200, {
          ok: true, usuarioId, version: restaurado.version,
          conteo: conteoProtegido(restaurado.estado)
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
        const lista = await almacen.listRecords('nexgile_respaldos', 10, { sinDatosRespaldo: true });
        return responder(res, 200, {
          ok: true,
          respaldos: lista.map((r) => ({
            id: r.id, creadoEn: r.value.creadoEn, origen: r.value.origen,
            resumen: r.value.resumen
          }))
        });
      }

      if (ruta === '/' || ruta === '/publica' || ruta === '/instalar') {
        return servirHtml(req, res, RUTA_PUBLICA);
      }
      if (ruta === '/mobile' || ruta === '/mobile/index.html') {
        return servirHtml(req, res, path.join(DIR_MOBILE, 'index.html'));
      }
      if (ruta.indexOf('/mobile/') === 0) {
        const nombreMobile = ruta.slice('/mobile/'.length);
        if (nombreMobile === '01-configuracion.js') {
          const configMobile = {
            supabaseUrl: String(env.SUPABASE_URL || 'https://oqsnuxcyoxohhfugqhyi.supabase.co'),
            supabaseAnonKey: clavePublicaSupabase(env),
            apiUrl: '',
            version: '4.12.113UI'
          };
          return responder(res, 200,
            'window.VIGIA_CONFIG = ' + JSON.stringify(configMobile).replace(/</g, '\\u003c') + ';\n',
            { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        }
        const tiposMobile = {
          'manifest.webmanifest': 'application/manifest+json; charset=utf-8',
          'service-worker.js': 'application/javascript; charset=utf-8',
          'icon-192.png': 'image/png', 'icon-512.png': 'image/png',
          'apple-touch-icon.png': 'image/png'
        };
        if (tiposMobile[nombreMobile]) {
          return responder(res, 200, leerArchivoCache(path.join(DIR_MOBILE, nombreMobile)),
            { 'Content-Type': tiposMobile[nombreMobile], 'Cache-Control': 'no-store' });
        }
      }
      if (ruta === '/cliente' || ruta === '/portal-cliente') {
        return servirHtml(req, res, RUTA_CLIENTE);
      }
      if (ruta === '/movil' || ruta === '/app-movil') {
        return servirHtml(req, res, RUTA_APP_MOVIL);
      }
      if (ruta === '/privada' || ruta === '/admin' || ruta === '/admin-movil') {
        const marcaPuente = '<script data-nexgile-puente-backend>';
        const config = '<script>window.NEXGILE_CONFIG={backend:true,apiBase:""};</script>';
        return servirHtml(req, res, RUTA_PRIVADA, (crudo) => crudo.includes(marcaPuente)
          ? crudo.replace(marcaPuente, config + marcaPuente)
          : crudo.replace('</head>', config + '</head>'));
      }
      if (ruta.endsWith('/03-Compartido/01-configuracion.js') || ruta === '/03-Compartido/01-configuracion.js') {
        const config = {
          supabaseUrl: String(env.SUPABASE_URL || ''),
          supabaseAnonKey: clavePublicaSupabase(env),
          apiUrl: '',
          registroAbierto: String(env.VIGIA_REGISTRO_ABIERTO || '').toLowerCase() !== 'false',
          mesesGratis: 1
        };
        return responder(res, 200,
          'window.VIGIA_CONFIG = ' + JSON.stringify(config).replace(/</g, '\\u003c') + ';\n',
          { 'Content-Type': 'application/javascript; charset=utf-8' });
      }

      if (ruta === '/03-Compartido/manifest.webmanifest' ||
          ruta.endsWith('/03-Compartido/manifest.webmanifest') ||
          ruta === '/03-Compartido/manifest-admin-movil.webmanifest' ||
          ruta === '/03-Compartido/manifest-movil.webmanifest') {
        return responder(res, 200,
          leerArchivoCache(path.join(RAIZ, '02-Frontend', '03-Compartido',
            ruta.endsWith('manifest-admin-movil.webmanifest')
              ? 'manifest-admin-movil.webmanifest'
              : (ruta.endsWith('manifest-movil.webmanifest')
                ? 'manifest-movil.webmanifest' : 'manifest.webmanifest'))),
          { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      if (ruta === '/service-worker.js') {
        return responder(res, 200,
          leerArchivoCache(path.join(RAIZ, '02-Frontend', '03-Compartido', 'service-worker.js')),
          { 'Content-Type': 'application/javascript; charset=utf-8', 'Service-Worker-Allowed': '/', 'Cache-Control': 'no-store' });
      }
      if (ruta === '/03-Compartido/icon-192.png' || ruta === '/03-Compartido/icon-512.png' ||
          ruta === '/03-Compartido/icon-maskable-512.png' ||
          ruta === '/03-Compartido/logo-vigia.png' ||
          ruta === '/03-Compartido/og-vigia.png' ||
          ruta === '/favicon.ico' || ruta === '/apple-touch-icon.png') {
        const icono = ruta.endsWith('og-vigia.png') ? 'og-vigia.png'
          : ruta.endsWith('icon-maskable-512.png') ? 'icon-maskable-512.png'
          : ruta.endsWith('logo-vigia.png') ? 'logo-vigia.png'
          : ruta.endsWith('512.png') ? 'icon-512.png' : 'icon-192.png';
        return responder(res, 200,
          leerArchivoCache(path.join(RAIZ, '02-Frontend', '03-Compartido', icono)),
          { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      }


      /* ----- avisos push ----- */
if (ruta === '/api/push/config' && req.method === 'GET') {
        await usuarioPublico(req);
        const claves = clavesVapid(env);
        return responder(res, 200, {
          ok: true,
          configurado: !!claves,
          clavePublica: claves ? claves.publica : ''
        });
      }
      if (ruta === '/api/push/suscribir' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const sub = esObjeto(cuerpo.suscripcion) ? cuerpo.suscripcion : {};
        const endpoint = texto(sub.endpoint, 800).trim();
        const llaves = esObjeto(sub.keys) ? sub.keys : {};
        let destino = null;
        try { destino = new URL(endpoint); } catch (e) { /* invalido abajo */ }
        if (!destino || destino.protocol !== 'https:' ||
            desdeB64url(llaves.p256dh).length !== 65 ||
            desdeB64url(llaves.auth).length < 16) {
          throw new ErrorHttp(400, 'Suscripcion de avisos no valida.');
        }
        limitar(req, 'push-suscribir:' + usuario.id, 20);
        const id = 'PUSH-' + hash(endpoint).slice(0, 24).toUpperCase();
        await almacen.upsertRecord('nexgile_push', id, {
          id,
          usuarioId: usuario.id,
          email: texto(usuario.email, 200),
          nombre: texto(usuario.nombre, 160),
          suscripcion: {
            endpoint,
            keys: {
              p256dh: texto(llaves.p256dh, 200),
              auth: texto(llaves.auth, 100)
            }
          },
          fecha: ahora()
        }, 'publica');
        return responder(res, 201, { ok: true, mensaje: 'Avisos activados en este equipo.' });
      }
      if (ruta === '/api/push/prueba' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'push-prueba:' + usuario.id, 10);
        const resultado = await enviarPushA(almacen, env,
          { usuarioId: usuario.id },
          { titulo: 'VIGIA', texto: 'Aviso de prueba: los avisos ya funcionan en este equipo.', url: '/' });
        return responder(res, 200, Object.assign({ ok: true }, resultado));
      }
      if (ruta === '/api/admin/push/generar-claves' && req.method === 'GET') {
        await exigirAdmin(req);
        const claves = generarClavesVapid();
        return responder(res, 200, {
          ok: true,
          instrucciones: 'Pega estos valores en Render > Environment como ' +
            'VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY, guarda y espera el despliegue. ' +
            'No los compartas ni los pongas en el codigo.',
          VAPID_PUBLIC_KEY: claves.publica,
          VAPID_PRIVATE_KEY: claves.privada,
          VAPID_SUBJECT: 'https://vigia-sio1.onrender.com'
        });
      }
      if (ruta === '/api/admin/push/enviar' && req.method === 'POST') {
        await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const titulo = texto(cuerpo.titulo, 120).trim();
        const mensaje = texto(cuerpo.texto, 300).trim();
        if (!titulo || !mensaje) {
          throw new ErrorHttp(400, 'Escribe titulo y texto del aviso.');
        }
        const email = texto(cuerpo.email, 200).trim();
        const resultado = await enviarPushA(almacen, env,
          email ? { email } : null,
          { titulo, texto: mensaje, url: texto(cuerpo.url, 300).trim() || '/' });
        return responder(res, 200, Object.assign({ ok: true }, resultado));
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
      if (ruta === '/api/pagos/enlace-externo' && req.method === 'POST') {
        /* Pago fuera de la app: el cliente toca Tarjeta o PayPal y sale
           a la pasarela segura. En PayPal ve el correo receptor puesto
           en el panel privado. VIGIA nunca ve ni guarda la tarjeta. */
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const config = await leerConfigCobro(almacen);
        if (!config.activo) throw new ErrorHttp(503, 'El cobro esta desactivado en Configuracion.');
        const plan = PLANES_ALQUILER.find((x) => x.id === String(cuerpo.plan || '').toLowerCase());
        if (!plan || plan.gratis) throw new ErrorHttp(400, 'Elige Profesional o Empresarial para pagar.');
        const metodo = String(cuerpo.metodo || '').toLowerCase() === 'tarjeta' ? 'tarjeta' : 'paypal';
        const precio = config.planes[plan.id].precio;
        const dias = config.planes[plan.id].dias;
        if (!(precio > 0)) {
          throw new ErrorHttp(503, 'El precio del plan ' + plan.nombre +
            ' todavia no esta puesto en el panel privado.');
        }
        limitar(req, 'pago-externo:' + usuario.id, 20);
        const pagoId = 'PAY-' + crypto.randomUUID().slice(0, 8).toUpperCase();
        const clienteId = idCorto('CL', usuario.id);
        const origen = origenPublico(req, env);
        const linkTarjeta = config.linkTarjeta && config.linkTarjeta[plan.id];
        let url = '';
        let proveedor = '';
        if (metodo === 'tarjeta' && linkTarjeta) {
          /* Pasarela de tarjeta propia (enlace de pago pegado en el
             panel privado, ej. Stripe o Azul): solo se redirige. */
          url = linkTarjeta;
          try {
            const u = new URL(url);
            if (/stripe\.com$/i.test(u.hostname)) {
              u.searchParams.set('client_reference_id', pagoId);
              url = u.toString();
            }
          } catch (e) { /* enlace ya validado al guardarlo */ }
          proveedor = 'Tarjeta (enlace externo)';
        } else {
          const correo = String(config.correoReceptor || '').trim();
          if (!correo) {
            throw new ErrorHttp(503, 'Falta el correo PayPal receptor en el panel privado ' +
              '(Cobro con tarjeta y PayPal). Sin ese correo no se puede salir a pagar.');
          }
          const modo = paypalModo(env, config);
          const hostPaypal = modo === 'live' ? 'www.paypal.com' : 'www.sandbox.paypal.com';
          const q = new URLSearchParams({
            cmd: '_xclick', business: correo,
            item_name: 'VIGIA Plan ' + plan.nombre + ' ' + dias + ' dias',
            amount: precio.toFixed(2), currency_code: config.moneda,
            custom: pagoId, invoice: pagoId, no_shipping: '1', rm: '1',
            charset: 'utf-8',
            return: origen + '/?pago=ok',
            cancel_return: origen + '/?pago=cancelado',
            notify_url: origen + '/api/pagos/paypal/ipn'
          });
          url = 'https://' + hostPaypal + '/cgi-bin/webscr?' + q.toString();
          proveedor = metodo === 'tarjeta' ? 'Tarjeta (PayPal externo)' : 'PayPal (externo)';
        }
        const pago = {
          id: pagoId, proveedor, estado: 'Creada', modo: paypalModo(env, config),
          ordenId: '', enlaceExterno: true, clienteId,
          usuarioId: usuario.id, email: texto(usuario.email, 200),
          nombre: texto(usuario.nombre, 160), plan: plan.nombre, planId: plan.id,
          monto: precio, moneda: config.moneda,
          precioVisibleRD: config.planes[plan.id].precioVisibleRD,
          dias, fecha: ahora()
        };
        await almacen.upsertRecord('nexgile_payments', pagoId, pago, 'publica');
        return responder(res, 201, {
          ok: true, url, pagoId, plan: plan.nombre, metodo,
          monto: precio, moneda: config.moneda, dias,
          correoPayPal: config.correoReceptor || ''
        });
      }
      if (ruta === '/api/pagos/paypal/ipn' && req.method === 'POST') {
        /* PayPal avisa aqui cuando el pago externo se completa. Solo se
           activa si PayPal verifica el aviso (VERIFIED) y coinciden
           receptor, monto, moneda y la referencia creada por VIGIA. */
        const crudo = await leerCuerpo(req);
        const params = new URLSearchParams(crudo);
        const config = await leerConfigCobro(almacen);
        const modo = paypalModo(env, config);
        const verificacion = await pedirJson(
          (modo === 'live' ? 'https://ipnpb.paypal.com' : 'https://ipnpb.sandbox.paypal.com') +
            '/cgi-bin/webscr', {},
          { method: 'POST', bodyCrudo: 'cmd=_notify-validate&' + crudo,
            contentType: 'application/x-www-form-urlencoded' }).catch(() => null);
        if (!verificacion || String(verificacion.crudo || '').trim() !== 'VERIFIED') {
          throw new ErrorHttp(400, 'Aviso de PayPal no verificado.');
        }
        if (String(params.get('payment_status') || '') !== 'Completed') {
          return responder(res, 200, { ok: true, ignorado: true });
        }
        const pagoId = texto(params.get('custom') || params.get('invoice'), 80).trim();
        const registro = pagoId
          ? await almacen.getRecord('nexgile_payments', pagoId) : null;
        if (!registro) throw new ErrorHttp(404, 'Ese pago no existe en VIGIA.');
        const pago = registro.value;
        const receptor = String(params.get('receiver_email') || '').trim().toLowerCase();
        const correo = String(config.correoReceptor || '').trim().toLowerCase();
        const monto = numero(params.get('mc_gross'), 0);
        const moneda = String(params.get('mc_currency') || '').toUpperCase();
        const txnId = texto(params.get('txn_id'), 80).trim();
        if (!correo || receptor !== correo || moneda !== pago.moneda ||
            Math.abs(monto - pago.monto) > 0.01 || !txnId) {
          throw new ErrorHttp(400, 'El pago no coincide con el plan. No se activo nada.');
        }
        if (pago.estado !== 'Completado') {
          const otros = await almacen.listRecords('nexgile_payments', 5000);
          if (otros.some((x) => x.value && x.id !== pago.id &&
              String(x.value.txnId || '') === txnId)) {
            throw new ErrorHttp(409, 'Esa transaccion ya activo otro pago.');
          }
          pago.estado = 'Completado';
          pago.txnId = txnId;
          pago.completadoEn = ahora();
          await almacen.upsertRecord('nexgile_payments', pago.id, pago, 'publica');
        }
        const vencimiento = await activarAlquilerPagado(almacen, pago,
          { id: pago.usuarioId, email: pago.email, nombre: pago.nombre },
          'PayPal', txnId);
        return responder(res, 200, { ok: true, plan: pago.plan, vencimiento });
      }
      if (ruta === '/api/pagos/paypal/client-token' && req.method === 'GET') {
        /* Token corto para los campos seguros de tarjeta dentro del
           cuadro premium. La tarjeta se escribe en PayPal, nunca
           llega a este servidor y no se guarda ningun numero. */
        const usuario = await usuarioPublico(req);
        const config = await leerConfigCobro(almacen);
        if (!config.activo) throw new ErrorHttp(503, 'El cobro esta desactivado en Configuracion.');
        if (!paypalConfigurado(env)) {
          throw new ErrorHttp(503, 'La pasarela de pago está en activación. Inténtalo más tarde.');
        }
        limitar(req, 'paypal-token:' + usuario.id, 30);
        const modo = paypalModo(env, config);
        const respuesta = await paypalPedir(env, modo,
          '/v1/identity/generate-token', 'POST', {});
        const clientToken = respuesta.datos && respuesta.datos.client_token;
        if ((respuesta.status !== 200 && respuesta.status !== 201) || !clientToken) {
          throw new ErrorHttp(502, 'PayPal no habilito los campos de tarjeta.');
        }
        return responder(res, 200, { ok: true, clientToken: String(clientToken) });
      }
      if (ruta === '/api/pagos/paypal/crear-orden' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const config = await leerConfigCobro(almacen);
        if (!config.activo) throw new ErrorHttp(503, 'El cobro por PayPal esta desactivado en Configuracion.');
        const plan = PLANES_ALQUILER.find((x) => x.id === String(cuerpo.plan || '').toLowerCase());
        if (!plan) throw new ErrorHttp(400, 'Plan de alquiler no valido.');
        if (plan.gratis) {
          throw new ErrorHttp(400, 'La version Basica es gratis. Elige Profesional o Empresarial para las funciones extras.');
        }
        const precio = config.planes[plan.id].precio;
        const dias = config.planes[plan.id].dias;
        if (!(precio > 0)) {
          const visibleRD = config.planes[plan.id].precioVisibleRD;
          throw new ErrorHttp(503, visibleRD > 0
            ? 'El Plan ' + plan.nombre + ' cuesta RD$' + visibleRD.toFixed(2) +
              ', pero PayPal no cobra en pesos dominicanos. Falta poner el equivalente en ' +
              config.moneda + ' en Configuracion > Cobro con tarjeta y PayPal.'
            : 'El precio del plan ' + plan.nombre +
              ' todavia no esta puesto en Configuracion > Cobro con tarjeta y PayPal.');
        }
        if (!paypalConfigurado(env)) {
          throw new ErrorHttp(503, 'La pasarela de pago está en activación. Inténtalo más tarde.');
        }
        limitar(req, 'paypal:' + usuario.id, 20);
        const modo = paypalModo(env, config);
        const pagoId = 'PAY-' + crypto.randomUUID().slice(0, 8).toUpperCase();
        const clienteId = idCorto('CL', usuario.id);
        const origen = (() => {
          const basePublica = String(env.PUBLIC_BASE_URL || env.APP_BASE_URL || '').trim();
          const candidatos = [basePublica, String(req.headers.origin || '')];
          const permitidos = String(env.CORS_ORIGINS || '').split(',')
            .map((x) => x.trim()).filter(Boolean);
          const hostPropio = String(req.headers.host || '').trim();
          for (const candidato of candidatos) {
            if (!candidato) continue;
            try {
              const u = new URL(candidato);
              const esLocal = ['localhost', '127.0.0.1'].includes(u.hostname);
              if ((u.protocol === 'https:' || (esLocal && u.protocol === 'http:')) &&
                  (u.host === hostPropio || permitidos.includes(u.origin) || esLocal ||
                   candidato === basePublica)) {
                return u.origin;
              }
            } catch (e) { /* origen no valido: se usa el host propio */ }
          }
          return 'https://' + hostPropio;
        })();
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
          monto: precio, moneda: config.moneda,
          precioVisibleRD: config.planes[plan.id].precioVisibleRD,
          dias, fecha: ahora()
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
        const registro = almacen.buscarRecordPorCampo
          ? await almacen.buscarRecordPorCampo('nexgile_payments', 'ordenId', ordenId)
          : (await almacen.listRecords('nexgile_payments', 5000))
              .find((x) => x.value && x.value.ordenId === ordenId);
        if (!registro) throw new ErrorHttp(404, 'Esa orden no existe en VIGIA.');
        const pago = registro.value;
        if (String(pago.usuarioId) !== String(usuario.id)) {
          throw new ErrorHttp(403, 'Esa orden pertenece a otra cuenta.');
        }
        if (pago.estado === 'Completado') {
          const vencimientoYa = await activarAlquilerPagado(
            almacen, pago, usuario, 'PayPal', ordenId);
          return responder(res, 200, {
            ok: true, yaEstaba: true, pago,
            alquiler: { plan: pago.plan, estado: 'Activo', vencimiento: vencimientoYa }
          });
        }
        if (!paypalConfigurado(env)) {
          throw new ErrorHttp(503, 'La pasarela de pago está en activación. Inténtalo más tarde.');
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
        const referenciaCaptura = String(unidad.reference_id || unidad.invoice_id || '');
        const customCaptura = String(unidad.custom_id || '');
        if ((datos.id && String(datos.id) !== ordenId) ||
            (referenciaCaptura && referenciaCaptura !== pago.id) ||
            (customCaptura && !customCaptura.startsWith(pago.clienteId + '|' + pago.planId + '|'))) {
          throw new ErrorHttp(502, 'La orden capturada por PayPal no coincide con el alquiler. Revisa el pago en PayPal.');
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
        const nuevoVencimiento = await activarAlquilerPagado(
          almacen, pagoCompleto, usuario, 'PayPal', ordenId);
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
      if (ruta === '/api/pagos/transferencia/reportar' && req.method === 'POST') {
        /* El ingeniero transfiere a la cuenta que le dio administracion
           (ninguna cuenta bancaria se muestra en la app) y reporta aqui
           el banco y la referencia. Queda Pendiente: el plan se activa
           cuando el admin aprueba en Pagos recibidos. */
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const config = await leerConfigCobro(almacen);
        if (!config.activo) {
          throw new ErrorHttp(503, 'El cobro esta desactivado en Configuracion.');
        }
        const plan = PLANES_ALQUILER.find((x) => x.id === String(cuerpo.plan || '').toLowerCase());
        if (!plan || plan.gratis) {
          throw new ErrorHttp(400, 'Elige Profesional o Empresarial para reportar tu transferencia.');
        }
        const referencia = texto(cuerpo.referencia, 120).trim();
        if (!referencia) {
          throw new ErrorHttp(400, 'Escribe el numero de referencia o comprobante de tu transferencia.');
        }
        const banco = texto(cuerpo.banco, 120).trim();
        const precioRD = config.planes[plan.id].precioVisibleRD;
        const dias = config.planes[plan.id].dias;
        if (!(precioRD > 0)) {
          throw new ErrorHttp(503, 'El precio del plan ' + plan.nombre + ' todavia no esta puesto en el panel privado.');
        }
        limitar(req, 'pago-transferencia:' + usuario.id, 10);
        const pagoId = 'PAY-' + crypto.randomUUID().slice(0, 8).toUpperCase();
        const pago = {
          id: pagoId, proveedor: 'Transferencia bancaria', estado: 'Pendiente',
          clienteId: idCorto('CL', usuario.id), usuarioId: usuario.id,
          email: texto(usuario.email, 200), nombre: texto(usuario.nombre, 160),
          plan: plan.nombre, planId: plan.id, monto: precioRD, moneda: 'DOP',
          dias, banco, referencia, fecha: ahora()
        };
        await almacen.upsertRecord('nexgile_payments', pagoId, pago, 'publica');
        return responder(res, 201, {
          ok: true, pagoId, estado: 'Pendiente',
          mensaje: 'Transferencia reportada. Queda pendiente: tu plan ' + plan.nombre +
            ' se activa cuando administracion confirme el deposito.'
        });
      }
      if (ruta === '/api/pagos/paypal/webhook' && req.method === 'POST') {
        const evento = await leerJson(req, 1024 * 1024);
        const webhookId = String(env.PAYPAL_WEBHOOK_ID || '').trim();
        const configWebhook = await leerConfigCobro(almacen);
        if (paypalModo(env, configWebhook) === 'live' && !webhookId) {
          throw new ErrorHttp(401, 'Webhook de PayPal sin configurar: falta configurar el webhook.');
        }
        if (webhookId && !paypalConfigurado(env)) {
          throw new ErrorHttp(401, 'Webhook de PayPal sin verificar: faltan credenciales de PayPal.');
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

      if ((ruta === '/api/fotos' || ruta === '/api/archivos') && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'foto:' + usuario.id, 600);
        const cuerpo = await leerJson(req);
        if (!esObjeto(cuerpo) || !esArchivoEnEstado(cuerpo.datos)) {
          throw new ErrorHttp(400, 'Falta el archivo en formato imagen o PDF.');
        }
        const acceso = await accesoCliente(almacen, usuario, true);
        if (!acceso.permitido) throw new ErrorHttp(403, mensajeAcceso(acceso));
        const claveArchivo = texto(cuerpo.clave, 240) || crypto.randomUUID();
        const archivoPrevio = parseArchivoDataUrl(cuerpo.datos);
        const idPrevio = idArchivo(env, usuario.id, claveArchivo, archivoPrevio.buffer);
        const yaGuardado = almacen.existeFoto
          ? await almacen.existeFoto(idPrevio, usuario.id).catch(() => false) : false;
        if (!yaGuardado) {
          const estadoActual = await almacen.getEstado(usuario.id).catch(() => null);
          if (contarUsoEstado(estadoActual && estadoActual.estado).fotos >= acceso.limites.fotos) {
            throw new ErrorHttp(402, mensajeLimite(acceso,
              { obras: 0, fotos: acceso.limites.fotos + 1 }));
          }
        }
        const guardada = await guardarArchivo(almacen, env, usuario, {
          clave: claveArchivo,
          obraId: texto(cuerpo.obraId, 120),
          nombre: texto(cuerpo.nombre, 200),
          datos: cuerpo.datos
        });
        return responder(res, 201, Object.assign({ ok: true }, guardada));
      }
      if (req.method === 'GET' && /^\/api\/(?:fotos|archivos)\/f[a-f0-9]{36}$/.test(ruta)) {
        const tokenEnlace = url.searchParams.get('enlace');
        let enlaceFoto = null;
        if (tokenEnlace) {
          enlaceFoto = (await resolverEnlaceCliente(almacen, tokenEnlace)).enlace;
          if (!enlaceVigente(enlaceFoto)) {
            throw new ErrorHttp(410, 'Este enlace ya no esta activo.');
          }
        }
        const foto = await obtenerArchivo(almacen, env, ruta.split('/').pop());
        if (!foto || !foto.buffer || !foto.buffer.length) throw new ErrorHttp(404, 'Archivo no encontrado.');
        if (enlaceFoto && foto.usuarioId &&
            String(foto.usuarioId) !== String(enlaceFoto.usuarioId)) {
          throw new ErrorHttp(410, 'Este enlace ya no esta activo.');
        }
        if (enlaceFoto) {
          const guardadoFoto = await almacen.getEstado(enlaceFoto.usuarioId)
            .catch(() => null);
          const estadoFoto = guardadoFoto && guardadoFoto.estado
            ? guardadoFoto.estado : {};
          const obrasFoto = listaCliente(estadoFoto.obras)
            .filter((o) => !o.archivada);
          const permitidasFoto = obrasPermitidasEnlace(enlaceFoto, obrasFoto);
          const idsPermitidos = new Set(permitidasFoto.map((o) => String(o.id)));
          const entradasFoto = listaCliente(estadoFoto.entradas)
            .filter((e) => idsPermitidos.has(String(e.obra)));
          const textoPermitido = JSON.stringify([permitidasFoto, entradasFoto]);
          if (!textoPermitido.includes(ruta.split('/').pop())) {
            throw new ErrorHttp(410, 'Este enlace ya no esta activo.');
          }
        }
        if (!enlaceFoto && foto.usuarioId) {
          /* 4.12.102UI aislamiento de archivos: conocer la direccion de
             una foto ya no basta. La abre su ingeniero con sesion, el
             administrador, o el cliente con su enlace de esa obra
             (arriba). La imagen de un anuncio activo es para todos. */
          const cookies = {};
          String(req.headers.cookie || '').split(';').forEach((parte) => {
            const corte = parte.indexOf('=');
            if (corte > 0) cookies[parte.slice(0, corte).trim()] =
              decodeURIComponent(parte.slice(corte + 1).trim());
          });
          let permitido = false;
          const tokenAdminFoto = String(req.headers['x-admin-session'] || '').trim() ||
            cookies.vigia_admin_archivos || '';
          if (tokenAdminFoto && verificarSesionAdmin(env, tokenAdminFoto)) {
            const revocadaFoto = await almacen.getRecord(
              'nexgile_sesiones_revocadas', hash(tokenAdminFoto)).catch(() => null);
            permitido = !revocadaFoto;
          }
          if (!permitido) {
            const cabecerasFoto = Object.assign({}, req.headers);
            if (!cabecerasFoto.authorization && cookies.vigia_usuario_archivos) {
              cabecerasFoto.authorization = 'Bearer ' + cookies.vigia_usuario_archivos;
            }
            const duenoFoto = await usuarioPublico({ headers: cabecerasFoto })
              .catch(() => null);
            permitido = !!duenoFoto &&
              String(duenoFoto.id) === String(foto.usuarioId);
          }
          if (!permitido) {
            const idFotoPedida = ruta.split('/').pop();
            const anunciosFoto = await almacen.listRecords('nexgile_anuncios', 500)
              .catch(() => []);
            permitido = anunciosFoto.some((registro) =>
              anuncioPublico(registro, hoyISO()) &&
              JSON.stringify(registro).includes(idFotoPedida));
          }
          if (!permitido) {
            throw new ErrorHttp(401, 'Inicia sesion para ver este archivo.');
          }
        }
        return responder(res, 200, foto.buffer, {
          'Content-Type': mimeSeguro(foto.mime),
          'Content-Length': String(foto.buffer.length),
          'Cache-Control': 'private, max-age=31536000, immutable'
        });
      }
      if (ruta === '/api/eventos' && req.method === 'GET') {
        limitar(req, 'eventos', 60);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-store',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });
        res.write('event: listo\ndata: {}\n\n');
        clientesEventos.add(res);
        const latido = setInterval(() => {
          try { res.write(': latido\n\n'); } catch (e) { /* cerrado */ }
        }, 25000);
        req.on('close', () => {
          clearInterval(latido);
          clientesEventos.delete(res);
        });
        return;
      }
      if (ruta === '/api/anuncios' && req.method === 'GET') {
        limitar(req, 'anuncios', 240);
        const hoy = hoyISO();
        const anuncios = (await almacen.listRecords('nexgile_anuncios', 500))
          .map((registro) => anuncioPublico(registro, hoy))
          .filter(Boolean)
          .sort((a, b) => (a.orden - b.orden) ||
            String(b.actualizadoEn).localeCompare(String(a.actualizadoEn)))
          .slice(0, 10);
        return responder(res, 200, { ok: true, anuncios },
          { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/mensajes' && req.method === 'GET') {
        limitar(req, 'mensajes', 240);
        /* Sin sesion solo salen los mensajes para todos (portal del
           cliente). Con sesion salen tambien los de ese usuario. */
        let clienteId = '';
        if (req.headers.authorization) {
          try {
            const usuarioMensaje = await usuarioPublico(req);
            clienteId = idCorto('CL', usuarioMensaje.id);
          } catch (e) { clienteId = ''; }
        }
        const mensajes = (await almacen.listRecords('nexgile_mensajes', 500))
          .map((registro) => mensajePublico(registro, clienteId))
          .filter(Boolean)
          .sort((a, b) => String(b.actualizadoEn)
            .localeCompare(String(a.actualizadoEn)))
          .slice(0, 20);
        return responder(res, 200, { ok: true, mensajes },
          { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/enlaces' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'enlace:' + usuario.id, 60);
        const cuerpo = await leerJson(req);
        const automatico = !!(cuerpo && cuerpo.automatico);
        const obraId = automatico ? 'auto' : texto(cuerpo && cuerpo.obraId, 120);
        if (!obraId) throw new ErrorHttp(400, 'Falta la obra del enlace.');
        const guardadoEnlace = await almacen.getEstado(usuario.id).catch(() => null);
        const estadoEnlace = guardadoEnlace && guardadoEnlace.estado
          ? guardadoEnlace.estado : {};
        let obraEnlace = null;
        if (obraId !== 'todas' && obraId !== 'auto' && obraId !== 'cliente') {
          obraEnlace = Array.isArray(estadoEnlace.obras)
            ? estadoEnlace.obras.find((o) => o && String(o.id) === obraId) : null;
          if (!obraEnlace) throw new ErrorHttp(404, 'Esa obra no existe en su cuenta. Sincronice primero.');
        }
        const perfilEnlace = perfilDueno(estadoEnlace);
        const nombreCliente = texto(cuerpo && cuerpo.nombreCliente, 120);
        if (obraId === 'cliente') {
          if (!nombreCliente) {
            throw new ErrorHttp(400, 'Falta el nombre corto del cliente.');
          }
          const slugBuscado = slugCliente(nombreCliente);
          const delCliente = (Array.isArray(estadoEnlace.obras)
            ? estadoEnlace.obras : []).filter((o) => o && !o.archivada &&
              slugCliente(o.cliente || o.client || '') === slugBuscado);
          if (!delCliente.length) {
            throw new ErrorHttp(404,
              'Ese cliente no tiene obras asignadas. Asigne el cliente en la obra y sincronice.');
          }
        }
        const slugEnlace = nombreCliente ? slugCortoCliente(nombreCliente)
          : slugCliente(automatico
            ? (perfilEnlace.empresa || perfilEnlace.nombre)
            : (obraEnlace ? obraEnlace.name : perfilEnlace.nombre));
        const dias = 3650; /* sin vencimiento mientras la obra avance */
        if (automatico) {
          const previos = await almacen.listEnlaces(usuario.id, 'auto');
          const vigente = previos.find((previo) => !previo.revocado);
          const renovar = !!(cuerpo && cuerpo.renovar);
          if (vigente && !renovar) {
            return responder(res, 200, {
              ok: true, existente: true, url: '', expiraEn: vigente.expiraEn
            });
          }
          if (renovar) {
            for (const previo of previos) {
              if (!previo.revocado) await almacen.revocarEnlace(usuario.id, previo.id);
            }
          }
        }
        let token = '';
        do {
          token = crypto.randomBytes(32).toString('base64')
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
        } while (token.includes('--'));
        const enlace = {
          id: 'en' + crypto.randomBytes(8).toString('hex'),
          tokenHash: hash(token), usuarioId: usuario.id, obraId,
          nombreCliente, slug: slugEnlace,
          creadoEn: ahora(),
          expiraEn: new Date(Date.now() + dias * 86400000).toISOString(),
          revocado: false, ultimoUso: null
        };
        await almacen.putEnlace(enlace);
        const origen = origenPublico(req, env);
        return responder(res, 201, {
          ok: true, id: enlace.id, expiraEn: enlace.expiraEn,
          nombreCliente, slug: slugEnlace,
          url: origen + '/cliente/' + (slugEnlace ? slugEnlace + '--' : '') + token
        });
      }
      if (ruta === '/api/enlaces' && req.method === 'GET') {
        const usuario = await usuarioPublico(req);
        const obraId = texto(url.searchParams.get('obraId') || '', 120);
        const lista = await almacen.listEnlaces(usuario.id, obraId || null);
        return responder(res, 200, {
          enlaces: lista.map((e) => ({
            id: e.id, obraId: e.obraId, creadoEn: e.creadoEn, expiraEn: e.expiraEn,
            nombreCliente: e.nombreCliente || '', slug: e.slug || '',
            revocado: !!e.revocado, ultimoUso: e.ultimoUso || null,
            vigente: !e.revocado
          }))
        });
      }
      if (ruta === '/api/enlaces' && req.method === 'DELETE') {
        const usuario = await usuarioPublico(req);
        const cuerpo = await leerJson(req);
        const idEnlace = texto((cuerpo && cuerpo.id) || url.searchParams.get('id') || '', 80);
        const ok = await almacen.revocarEnlace(usuario.id, idEnlace);
        if (!ok) throw new ErrorHttp(404, 'Ese enlace no existe en su cuenta.');
        return responder(res, 200, { ok: true });
      }
      if (req.method === 'GET' && /^\/cliente\/[A-Za-z0-9_-]{20,140}(\/[A-Za-z0-9_%-]{1,180})?$/.test(ruta)) {
        limitar(req, 'cliente', 180);
        const partes = ruta.split('/');
        const contexto = await contextoPortalCliente(
          almacen, env, partes[2], partes[3] ? decodificar(partes[3]) : '');
        if (!contexto) return responder(res, 410, paginaEnlaceVencido());
        almacen.tocarEnlace(contexto.enlace.id).catch(() => {});
        let htmlCliente = '';
        try { htmlCliente = fs.readFileSync(RUTA_CLIENTE, 'utf8'); } catch (e) { htmlCliente = ''; }
        if (!htmlCliente) {
          return responder(res, 200, paginaCliente(contexto.obra,
            contexto.estado.entradas, contexto.enlace.expiraEn,
            contexto.esTodas ? '/cliente/' + partes[2] : '', contexto.token),
            { 'X-Robots-Tag': 'noindex, nofollow' });
        }
        return responder(res, 200, htmlCliente, {
          'X-Robots-Tag': 'noindex, nofollow',
          'Cache-Control': 'no-store'
        });
      }
      const coincidenciaClienteApi = ruta.match(
        /^\/api\/cliente\/([A-Za-z0-9_-]{20,140})(?:\/(presencia|ia))?$/);
      if (coincidenciaClienteApi &&
          ((req.method === 'GET' && !coincidenciaClienteApi[2]) ||
           (req.method === 'POST' && coincidenciaClienteApi[2]))) {
        limitar(req, 'cliente-api', 240);
        const cuerpoCliente = req.method === 'POST' ? await leerJson(req) : {};
        const obraPedida = texto(
          url.searchParams.get('obra') || (cuerpoCliente && cuerpoCliente.obraId) || '', 180);
        const contexto = await contextoPortalCliente(
          almacen, env, coincidenciaClienteApi[1], obraPedida);
        if (!contexto) throw new ErrorHttp(410, 'Este enlace ya no esta activo.');
        almacen.tocarEnlace(contexto.enlace.id).catch(() => {});
        if (!coincidenciaClienteApi[2]) {
          return responder(res, 200, contexto.portal,
            { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
        }
        if (coincidenciaClienteApi[2] === 'presencia') {
          const sesionId = texto(cuerpoCliente && cuerpoCliente.sesionId, 80)
            .replace(/[^A-Za-z0-9_-]/g, '');
          if (sesionId.length < 8) throw new ErrorHttp(400, 'Falta la sesion del portal.');
          const estadoPresencia = ['activo', 'oculto', 'cerrado']
            .includes(cuerpoCliente && cuerpoCliente.estado)
            ? cuerpoCliente.estado : 'activo';
          const presencia = await almacen.putPresencia({
            id: 'pr' + hash(contexto.enlace.id + '|' + sesionId).slice(0, 24),
            enlaceId: contexto.enlace.id, usuarioId: contexto.enlace.usuarioId,
            obraId: texto(contexto.obra.id, 120), sesionId,
            estado: estadoPresencia,
            duenoSlug: contexto.enlace.slug ||
              slugCliente(contexto.perfil.empresa || contexto.perfil.nombre),
            ruta: texto(cuerpoCliente && cuerpoCliente.ruta, 160),
            idioma: texto(cuerpoCliente && cuerpoCliente.idioma, 30),
            plataforma: texto(cuerpoCliente && cuerpoCliente.plataforma, 60),
            pantalla: texto(cuerpoCliente && cuerpoCliente.pantalla, 30),
            zonaHoraria: texto(cuerpoCliente && cuerpoCliente.zonaHoraria, 60),
            ipHash: hash(ipCliente(req)).slice(0, 24),
            userAgent: texto(req.headers['user-agent'], 240),
            creadoEn: ahora(), ultimoLatido: ahora()
          });
          return responder(res, 200, {
            ok: true, presencia: presenciaPublica(presencia),
            ia: { viva: contexto.portal.ia.viva, resumen: contexto.analisis.resumen,
              alertas: contexto.analisis.alertas.length }
          }, { 'Cache-Control': 'no-store' });
        }
        limitar(req, 'cliente-ia', 60);
        if (!contexto.portal.ia.viva) {
          return responder(res, 200, { ok: true, ia: {
            respuesta: 'La IA de este proyecto esta desactivada en los ajustes del ingeniero.',
            aclaraciones: [], alertas: [], sugerencias: []
          } });
        }
        return responder(res, 200, { ok: true,
          ia: responderIaViva(cuerpoCliente && cuerpoCliente.pregunta,
            contexto.portal, contexto.analisis),
          clima: contexto.clima }, { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/ia/viva' && req.method === 'GET') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'ia-viva:' + usuario.id, 120);
        const guardado = await almacen.getEstado(usuario.id).catch(() => null);
        const estado = guardado && guardado.estado ? guardado.estado : {};
        const perfil = perfilDueno(estado);
        const [presencias, enlaces] = await Promise.all([
          almacen.listPresencias
            ? almacen.listPresencias({ usuarioId: usuario.id }).catch(() => []) : [],
          almacen.listEnlaces(usuario.id, null).catch(() => [])
        ]);
        const ecosistema = analizarEcosistemaIa(estado, presencias, enlaces);
        let clima = null;
        if (perfil.tipoIa === 'completa' || perfil.tipoIa === 'clima') {
          const conCoords = listaCliente(estado.obras)
            .filter((o) => !o.archivada).map((o) => parseCoords(o)).find(Boolean);
          if (conCoords) clima = await obtenerClimaIa(env, conCoords.lat, conCoords.lng);
        }
        return responder(res, 200, { ok: true, tipoIa: perfil.tipoIa,
          viva: perfil.tipoIa !== 'apagada', ia: ecosistema, clima },
          { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/ia/preguntar' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'ia-preguntar:' + usuario.id, 60);
        const cuerpo = await leerJson(req);
        const guardado = await almacen.getEstado(usuario.id).catch(() => null);
        const estado = guardado && guardado.estado ? guardado.estado : {};
        const perfil = perfilDueno(estado);
        if (perfil.tipoIa === 'apagada') {
          return responder(res, 200, { ok: true, ia: {
            respuesta: 'La IA esta desactivada en Ajustes > IA de VIGIA.',
            aclaraciones: [], alertas: [], sugerencias: [] } });
        }
        const pregunta = texto(cuerpo && cuerpo.pregunta, 500);
        const q = normalizarPregunta(pregunta);
        if (/cliente|viendo|portal|enlace|ecosistema|conectad/.test(q)) {
          const [presencias, enlaces] = await Promise.all([
            almacen.listPresencias
              ? almacen.listPresencias({ usuarioId: usuario.id }).catch(() => []) : [],
            almacen.listEnlaces(usuario.id, null).catch(() => [])
          ]);
          const ecosistema = analizarEcosistemaIa(estado, presencias, enlaces);
          return responder(res, 200, { ok: true, ia: {
            respuesta: ecosistema.resumen, aclaraciones: [
              'Cliente viendo ahora significa que su portal envio latido en los ultimos 90 segundos. No puede editar: solo ve, baja fotos y documentos, y me pregunta.'],
            alertas: ecosistema.alertas, sugerencias: ['¿Qué obra necesita atención?',
              '¿Va a llover?', 'Aclárame los puntos importantes']
          }, ecosistema });
        }
        const obras = listaCliente(estado.obras).filter((o) => !o.archivada);
        if (!obras.length) {
          return responder(res, 200, { ok: true, ia: {
            respuesta: 'Todavia no tienes obras activas. Crea la primera y empiezo a leer su avance, bitacora, fotos y clima.',
            aclaraciones: [], alertas: [], sugerencias: [] } });
        }
        /* La salud de cada obra se calcula una sola vez, no en cada
           comparacion del ordenamiento. */
        const obra = obraDesdeSegmento(obras, texto(cuerpo && cuerpo.obraId, 180)) ||
          obras.map((o) => ({ o, salud: analizarObraIa(estado, o, null).salud }))
            .sort((a, b) => a.salud - b.salud)[0].o;
        const coords = parseCoords(obra);
        const clima = (perfil.tipoIa === 'completa' || perfil.tipoIa === 'clima') && coords
          ? await obtenerClimaIa(env, coords.lat, coords.lng) : null;
        const portal = datosPortalCliente(estado, obra, '', null, guardado);
        const analisis = analizarObraIa(estado, obra, clima);
        return responder(res, 200, { ok: true,
          ia: responderIaViva(pregunta, portal, analisis), clima, analisis });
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
        limitar(req, 'estado:' + usuario.id, 180);
        const estado = await leerJson(req);
        if (!esObjeto(estado) || !Array.isArray(estado.obras)) {
          throw new ErrorHttp(400, 'El estado debe ser un objeto con la lista de obras.');
        }
        if (estado.obras.length > 500 || (Array.isArray(estado.entradas) && estado.entradas.length > 5000)) {
          throw new ErrorHttp(413, 'El estado supera el tamano permitido.');
        }
        const acceso = await accesoCliente(almacen, usuario, true);
        if (!acceso.permitido) throw new ErrorHttp(403, mensajeAcceso(acceso));
        const usoNuevo = contarUsoEstado(estado);
        if (usoNuevo.obras > acceso.limites.obras ||
            usoNuevo.fotos > acceso.limites.fotos) {
          const anterior = await almacen.getEstado(usuario.id).catch(() => null);
          const usoAnterior = contarUsoEstado(anterior && anterior.estado);
          /* Quien ya tenia mas datos conserva todo y puede editar; el
             limite frena crecer por encima de lo que ya tenia. */
          if (usoNuevo.obras > Math.max(acceso.limites.obras, usoAnterior.obras) ||
              usoNuevo.fotos > Math.max(acceso.limites.fotos, usoAnterior.fotos)) {
            throw new ErrorHttp(402, mensajeLimite(acceso, usoNuevo));
          }
        }
        const guardadoPrevio = await almacen.getEstado(usuario.id).catch(() => null);
        /* Candado 1 (descargar antes de subir): la app 3.1.5.8.0D declara la
           version base que descargo del servidor en esta sesion. Si no
           coincide con la guardada, no sube nada hasta descargar. */
        if (req.headers['x-vigia-app'] !== undefined) {
          const baseDeclarada = numero(req.headers['x-vigia-base'], -1);
          const versionGuardada = guardadoPrevio ? guardadoPrevio.version : 0;
          if (baseDeclarada !== versionGuardada) {
            throw new ErrorHttp(409, 'Proteccion de datos: antes de subir hay que ' +
              'descargar la version del servidor (base ' + baseDeclarada +
              ', servidor ' + versionGuardada + '). No se guardo nada.');
          }
        }
        /* Proteccion contra el vacio: un cliente que abre sin datos
           (servidor despertando, sesion nueva, carga fallida) no puede
           pisar las obras guardadas con un estado vacio. Solo pasa si el
           usuario elimino su ultima obra y lo confirmo en la app. */
        if (estado.obras.length === 0 &&
            String(req.headers['x-vigia-borrado-total'] || '') !== 'confirmado') {
          const obrasGuardadas = guardadoPrevio && guardadoPrevio.estado &&
            Array.isArray(guardadoPrevio.estado.obras) ? guardadoPrevio.estado.obras.length : 0;
          if (obrasGuardadas > 0) {
            throw new ErrorHttp(409, 'Proteccion de datos: el servidor conserva ' +
              obrasGuardadas + ' obra(s) y no acepto guardar un estado vacio encima.');
          }
        }
        /* Candado 2 (reduccion confirmada): si el estado nuevo trae menos
           obras, entradas, lugares o fotos que el guardado, solo pasa si
           la app confirma que el usuario borro en este equipo. Una carga
           incompleta o un equipo desactualizado no puede encoger la nube. */
        if (guardadoPrevio && guardadoPrevio.estado &&
            String(req.headers['x-vigia-reduccion'] || '') !== 'confirmada' &&
            String(req.headers['x-vigia-borrado-total'] || '') !== 'confirmado') {
          const antes = conteoProtegido(guardadoPrevio.estado);
          const despues = conteoProtegido(estado);
          if (reduccionProtegida(antes, despues)) {
            throw new ErrorHttp(409, 'Proteccion de datos: el guardado traia menos ' +
              'datos que el servidor (obras ' + antes.obras + '->' + despues.obras +
              ', entradas ' + antes.entradas + '->' + despues.entradas +
              ', lugares ' + antes.lugares + '->' + despues.lugares +
              ', fotos ' + antes.fotos + '->' + despues.fotos +
              ') y no se acepto sin confirmacion de borrado.');
          }
        }
        const mapaArchivos = {};
        const archivosExtraidos = await extraerArchivosDelEstado(almacen, env, usuario, estado, mapaArchivos);
        const versionEsperada = numero(req.headers['x-vigia-version'], 0);
        let resultado;
        try {
          resultado = await almacen.putEstado(usuario, estado, versionEsperada);
        } catch (e) {
          if (e && e.status === 409 && Object.keys(mapaArchivos).length) {
            await almacen.tocarEstado(usuario.id, (estadoActual) =>
              aplicarUrlsArchivo(estadoActual, mapaArchivos) > 0).catch(() => {});
          }
          throw e;
        }
        const sync = await sincronizarPublicaAPrivada(almacen, usuario, estado)
          .catch((e) => { console.error('sync publica->privada:', e.message); return null; });
        return responder(res, 200, { ok: true, version: resultado.version, fotosExtraidas: archivosExtraidos, archivosExtraidos, sincronizado: !!sync, proyectos: sync ? sync.proyectos : 0, acceso: resumenAcceso(acceso) });
      }
      if (ruta === '/api/accion' && req.method === 'POST') {
        const usuario = await usuarioPublico(req);
        limitar(req, 'accion:' + usuario.id, 600);
        const accion = await leerJson(req, 64 * 1024);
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
      if (ruta === '/api/admin/login-oauth' && req.method === 'POST') return await iniciarSesionAdminOauth(req, res);
      if (ruta === '/api/admin/recuperar' && req.method === 'POST') return await recuperarSesionAdmin(req, res);
      if ((ruta === '/api/admin/logout' || ruta === '/api/admin/cerrar-sesion') && req.method === 'POST') {
        return await cerrarSesionAdmin(req, res);
      }
      if (ruta === '/api/admin/sesion' && req.method === 'GET') {
        const sesion = await exigirAdmin(req);
        return responder(res, 200, { ok: true, usuario: sesion.usuario, rol: 'Administrador', expiraEn: sesion.expiraEn || null });
      }
      if (ruta === '/api/admin/acciones' && req.method === 'POST') return await accionesAdmin(req, res);
      if (ruta === '/api/admin/ia-viva' && req.method === 'GET') {
        await exigirAdmin(req);
        const clientesIa = await almacen.listRecords('nexgile_clients', 5000);
        const proyectosIa = await almacen.listRecords('nexgile_projects', 5000);
        const presenciasIa = almacen.listPresencias
          ? await almacen.listPresencias({ limite: 500 }).catch(() => []) : [];
        const enlacesIa = almacen.listEnlacesTodos
          ? await almacen.listEnlacesTodos().catch(() => []) : [];
        const ia = resumenIaAdmin(clientesIa, proyectosIa, presenciasIa);
        ia.enlacesVigentes = enlacesIa.filter(enlaceVigente).length;
        return responder(res, 200, { ok: true, ia }, { 'Cache-Control': 'no-store' });
      }
      if (ruta === '/api/admin/ia/preguntar' && req.method === 'POST') {
        await exigirAdmin(req);
        const cuerpo = await leerJson(req);
        const clientesIa = await almacen.listRecords('nexgile_clients', 5000);
        const proyectosIa = await almacen.listRecords('nexgile_projects', 5000);
        const presenciasIa = almacen.listPresencias
          ? await almacen.listPresencias({ limite: 500 }).catch(() => []) : [];
        const ia = resumenIaAdmin(clientesIa, proyectosIa, presenciasIa);
        const q = normalizarPregunta(cuerpo && cuerpo.pregunta);
        let respuesta = ia.resumen;
        if (/viendo|portal|conectad|presencia|cliente/.test(q)) {
          respuesta = ia.presencia.enLinea
            ? 'Ahora mismo hay ' + ia.presencia.enLinea + ' cliente(s) viendo su portal, de ' +
              ia.presencia.usuariosEnLinea + ' cuenta(s) de ingeniero.'
            : 'Ahora mismo ningun cliente esta viendo su portal. El ultimo latido queda guardado 7 dias.';
        } else if (/critic|riesgo|problema|alerta/.test(q)) {
          respuesta = ia.proyectosCriticos
            ? 'Hay ' + ia.proyectosCriticos + ' proyecto(s) en estado critico y ' +
              ia.sinMovimiento7Dias + ' sin movimiento en 7 dias.'
            : 'No hay proyectos en estado critico. Sin movimiento en 7 dias: ' +
              ia.sinMovimiento7Dias + '.';
        }
        return responder(res, 200, { ok: true, ia: {
          respuesta,
          aclaraciones: ['Viendo ahora = latido del portal en los ultimos 90 segundos. El cliente solo lee y baja; no edita la obra.'],
          alertas: [], sugerencias: ['¿Quién está viendo su portal?',
            '¿Qué proyectos están críticos?', '¿Cómo está el ecosistema?']
        }, ecosistema: ia });
      }
      if (ruta === '/api/admin/estado-comunicacion' && req.method === 'GET') {
        await exigirAdmin(req);
        const presenciasCom = almacen.listPresencias
          ? await almacen.listPresencias({ limite: 500 }).catch(() => []) : [];
        const presenciaCom = resumenPresencias(presenciasCom);
        const iaCom = { viva: true, clientesViendoAhora: presenciaCom.enLinea,
          usuariosConClienteEnLinea: presenciaCom.usuariosEnLinea };
        let anunciosActivosCom = 0;
        try {
          const filasCom = await almacen.listRecords('nexgile_anuncios', 500);
          const hoyCom = ahora().slice(0, 10);
          anunciosActivosCom = filasCom.filter((f) => {
            const v = (f && f.value) || {};
            return v.activo !== false && (!v.inicio || v.inicio <= hoyCom) &&
              (!v.fin || v.fin >= hoyCom);
          }).length;
        } catch (e) { anunciosActivosCom = 0; }
        const diagCom = (ultimaSyncCom) => diagnosticoComunicacion({
          baseDatos: almacen.tipo, ultimaSync: ultimaSyncCom,
          anunciosActivos: anunciosActivosCom, presencia: presenciaCom,
          supabaseConfigurado: !!(env.SUPABASE_URL && clavePublicaSupabase(env)),
          storageConfigurado: supabaseStorageConfigurado(env),
          paypalConfigurado: paypalConfigurado(env)
        });
        if (almacen.contarRecords) {
          const clientes = await almacen.contarRecords('nexgile_clients');
          const proyectos = await almacen.contarRecords('nexgile_projects');
          const publicos = await almacen.contarRecords('nexgile_projects', 'publica');
          return responder(res, 200, {
            ok: true, baseDatos: almacen.tipo, version: VERSION,
            clientes: clientes.total,
            proyectosTotales: proyectos.total,
            proyectosDesdePublica: publicos.total,
            ultimaSync: publicos.ultima || '',
            presencia: { enLinea: presenciaCom.enLinea, total: presenciaCom.total,
              usuariosEnLinea: presenciaCom.usuariosEnLinea },
            anunciosActivos: anunciosActivosCom,
            diagnostico: diagCom(publicos.ultima || ''),
            ia: iaCom
          });
        }
        const clientes = await almacen.listRecords('nexgile_clients', 5000);
        const proyectos = await almacen.listRecords('nexgile_projects', 5000);
        const publicos = proyectos.filter((p) => p.origen === 'publica');
        return responder(res, 200, {
          ok: true, baseDatos: almacen.tipo, version: VERSION,
          clientes: clientes.length,
          proyectosTotales: proyectos.length,
          proyectosDesdePublica: publicos.length,
          ultimaSync: publicos.reduce((max, p) => (String(p.updated_at) > max ? String(p.updated_at) : max), ''),
          presencia: { enLinea: presenciaCom.enLinea, total: presenciaCom.total,
            usuariosEnLinea: presenciaCom.usuariosEnLinea },
          anunciosActivos: anunciosActivosCom,
          diagnostico: diagCom(publicos.reduce((max, p) =>
            (String(p.updated_at) > max ? String(p.updated_at) : max), '')),
          ia: iaCom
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
    if (!clavePublicaSupabase(env)) faltan.push('SUPABASE_ANON_KEY');
    if (!claveAdminEsperada(env) && !adminConfigurado(env)) faltan.push('ADMIN_PASSWORD');
    if (faltan.length) {
      console.error('Faltan variables de entorno en produccion: ' + faltan.join(', ') + '.');
      process.exit(1);
    }
    if (!configStorage(env)) {
      console.warn('Sin SUPABASE_SERVICE_ROLE_KEY: las fotos y PDF quedan en la base de datos. ' +
        'Agregala en Render > Environment para guardarlos en Supabase Storage.');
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
  /* Anti-502: el puerto abre DE INMEDIATO y la base de datos
     conecta en segundo plano con reintentos. Antes, si Supabase
     tardaba o fallaba, el proceso moria antes de escuchar y
     Render respondia 502 en bucle. */
  const estadoArranque = { listo: false };
  const puerto = numero(env.PORT, 3000);
  const servidorHttp = crearServidor({ env, almacen, estadoArranque });
  servidorHttp.keepAliveTimeout = 65000;
  servidorHttp.headersTimeout = 66000;
  servidorHttp.listen(puerto, () => {
    console.log('Nexgile + VIGIA escuchando en el puerto ' + puerto);
    console.log('Publica: /   Privada: /privada   Salud: /api/salud');
  });
  ['SIGTERM', 'SIGINT'].forEach((senal) => {
    process.on(senal, () => {
      console.log('Senal ' + senal + ': cerrando con calma.');
      servidorHttp.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 8000).unref();
    });
  });
  (async () => {
    for (;;) {
      try {
        await almacen.init();
        estadoArranque.listo = true;
        if (almacen.descripcion) {
          console.log('Base de datos conectada: ' + almacen.descripcion.host + ':' + almacen.descripcion.puerto +
            ' usuario ' + almacen.descripcion.usuario +
            (almacen.descripcion.usuarioCorregido ? ' (usuario pooler corregido automaticamente)' : ''));
        } else {
          console.log('Almacen listo.');
        }
        break;
      } catch (e) {
        console.error('Base de datos aun no conecta, reintento en 15s: ' +
          (e && e.message ? e.message : e));
        await new Promise((res) => setTimeout(res, 15000));
      }
    }
  })();
}

if (require.main === module) {
  /* Anti-502: un error suelto se registra, no tumba el servidor. */
  process.on('unhandledRejection', (e) => {
    console.error('Promesa sin atrapar (el servidor sigue vivo):',
      e && e.message ? e.message : e);
  });
  process.on('uncaughtException', (e) => {
    console.error('Error sin atrapar (el servidor sigue vivo):',
      e && e.message ? e.message : e);
  });
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = {
  crearServidor, AlmacenArchivo, AlmacenPostgres, normalizarDatabaseUrl,
  parseMonto, parseCoords, sincronizarPublicaAPrivada, sincronizarPrivadaAPublica,
  firmarSesionAdmin, verificarSesionAdmin, adminConfigurado,
  sumarUnMes, accesoCliente, crearRespaldo, datosRespaldo,
  extraerFotosDelEstado, guardarFoto, extraerArchivosDelEstado, guardarArchivo,
  aplicarUrlsArchivo, extraerArchivoDeDocumento, obtenerArchivo,
  configStorage, supabaseStorageConfigurado, registrarUsuarioSupabase, VERSION,
  mapearResultadosPhoton, conteoProtegido, reduccionProtegida,
  slugCliente, tokenDesdeSegmento, datosPortalCliente, interpretarClimaIa,
  analizarObraIa, responderIaViva, analizarEcosistemaIa, resumenPresencias,
  resumenIaAdmin, contextoPortalCliente, normalizarAyudaCliente, avanceDeObra
};
