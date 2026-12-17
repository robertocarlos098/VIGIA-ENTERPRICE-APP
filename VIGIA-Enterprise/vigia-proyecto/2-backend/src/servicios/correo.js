'use strict';

const nodemailer = require('nodemailer');

function configurado(correo) {
  return Boolean(correo.host && correo.remitente && correo.destinatarios.length);
}

/* Resumen de vencimientos de 7 dias o menos, listo para enviar por correo. */
function resumenVencimientos(estado, hoy = new Date()) {
  const inicio = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const lineas = [];
  for (const obra of estado.obras || []) {
    if (obra.archivada) continue;
    for (const v of obra.vencimientos || []) {
      const fecha = new Date(`${v.fecha}T00:00:00`);
      if (isNaN(fecha.getTime())) continue;
      const dias = Math.round((fecha - inicio) / 86400000);
      if (dias <= 7) {
        const cuando = dias < 0 ? `vencido hace ${-dias} día(s)` : dias === 0 ? 'vence hoy' : `vence en ${dias} día(s)`;
        lineas.push(`${obra.name}: ${v.tipo} ${v.nombre} (${cuando})`);
      }
    }
  }
  return lineas;
}

/* Envia un aviso. Si el correo no esta configurado, no intenta enviar y lo informa. */
async function enviarAviso(correo, asunto, texto) {
  if (!configurado(correo)) {
    return { enviado: false, motivo: 'El correo no está configurado en el servidor' };
  }
  const transporte = nodemailer.createTransport({
    host: correo.host,
    port: correo.puerto,
    secure: correo.puerto === 465,
    auth: correo.usuario ? { user: correo.usuario, pass: correo.clave } : undefined,
  });
  await transporte.sendMail({
    from: correo.remitente,
    to: correo.destinatarios.join(', '),
    subject: asunto,
    text: texto,
  });
  return { enviado: true };
}

module.exports = { configurado, resumenVencimientos, enviarAviso };
