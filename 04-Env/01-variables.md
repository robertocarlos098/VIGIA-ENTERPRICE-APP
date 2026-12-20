# Variables de entorno

Todas se configuran en Render > Environment. Ninguna clave secreta va en
el HTML, en GitHub ni en el frontend.

| Variable | Obligatoria | Para que |
| --- | --- | --- |
| DATABASE_URL | Si | PostgreSQL de Supabase donde viven obras, clientes y proyectos |
| SUPABASE_URL | Si | Proyecto Supabase de la sesion de clientes de VIGIA publica |
| SUPABASE_ANON_KEY | Si | Clave anon o publishable de Supabase; es publica por diseno |
| SUPABASE_SERVICE_ROLE_KEY | Para Storage | Clave service_role de Supabase; solo vive en Render y guarda fotos y PDF en Supabase Storage. Nunca va en el HTML ni en GitHub |
| SUPABASE_STORAGE_BUCKET | No | Bucket privado de archivos; por defecto vigia-archivos y el backend lo crea solo si no existe |
| ADMIN_USER | Si | Usuario de la pantalla VIGIA ADMIN; en Render viene como admin |
| ADMIN_PASSWORD | Si | Contrasena que escribes en VIGIA ADMIN |
| ADMIN_SESSION_SECRET | Si | Firma interna de la sesion del admin; no se escribe en pantalla |
| ADMIN_EMAILS | No | Correos Supabase autorizados a entrar tambien al admin |
| CORS_ORIGINS | No | Solo si la publica se hospeda en otro dominio |
| PAYPAL_CLIENT_ID | Para cobrar | Client ID de tu app en developer.paypal.com |
| PAYPAL_CLIENT_SECRET | Para cobrar | Secret de tu app PayPal; nunca va en el HTML |
| PAYPAL_MODE | No | sandbox para pruebas, live para cobro real |
| PAYPAL_WEBHOOK_ID | Para cobrar en live | ID del webhook PayPal apuntando a /api/pagos/paypal/webhook; en modo live el servidor rechaza avisos sin verificar |
| VIGIA_REGISTRO_ABIERTO | No | true deja registrar clientes nuevos; false cierra el registro y solo entran los que ya tienen cuenta |
| RESPALDO_AUTOMATICO | No | true guarda una copia diaria en la base (ultimas 3); false lo apaga |
| DB_POOL_MAX | No | Conexiones simultaneas del backend a PostgreSQL; 12 por defecto. Subelo solo si tu plan de Supabase/pooler lo admite |
| VIGIA_FOTO_SECRET | No | Firma interna de las URL de fotos; si falta usa ADMIN_SESSION_SECRET. No la cambies despues de tener fotos, porque cambiarian sus URL |

ADMIN_PASSWORD la escribes tu en Render > Environment y el proyecto no la
reemplaza al sincronizar. ADMIN_SESSION_SECRET puede generarlo Render; es
una firma interna y no se escribe en la pantalla de acceso.

DATABASE_URL sale de Supabase > Connect o Settings > Database, usando la
conexion Session del pooler. Si la clave de la base tiene caracteres
especiales, en la URL deben ir codificados.

Formato correcto de DATABASE_URL en Render (Session pooler):

postgresql://postgres.<referencia>:<clave-base-datos>@aws-1-us-east-2.pooler.supabase.com:5432/postgres

El backend corrige automaticamente el usuario si en el pooler pusiste solo
postgres, tomando la referencia desde SUPABASE_URL. No puede corregir una
clave equivocada ni [YOUR-PASSWORD] sin sustituir: eso se cambia en Render >
Environment o se restablece en Supabase > Settings > Database.

## Cobro del alquiler: PayPal, tarjeta y bancos

1. En developer.paypal.com crea una app (primero en Sandbox para probar).
2. Copia Client ID y Secret a Render > Environment como PAYPAL_CLIENT_ID y
   PAYPAL_CLIENT_SECRET. PAYPAL_MODE=sandbox para pruebas; live para cobrar
   de verdad con las credenciales Live de la misma app.
3. En VIGIA ADMIN > Configuracion > Cobro con tarjeta, PayPal y bancos pon el correo receptor,
   el precio visible en RD$ y el cobro PayPal equivalente en USD/EUR de cada plan, y guarda. El Plan Avanzado se muestra en RD$3,000.00 por 30 dias; PayPal no cobra en pesos dominicanos.
4. El cliente entra a la app publica > Ajustes > Alquiler de VIGIA, elige
   plan y paga con PayPal. Al completarse, el backend activa su alquiler,
   extiende el vencimiento y el pago aparece en Configuracion > Pagos
   recibidos y en Auditoria.
5. Crea un webhook en PayPal hacia
   https://TU-DOMINIO/api/pagos/paypal/webhook y pon su ID en
   PAYPAL_WEBHOOK_ID. En modo live es obligatorio para aceptar avisos.

## Cobro por transferencia bancaria (pesos dominicanos)

No lleva llaves ni variables en Render. En VIGIA ADMIN > Configuracion >
Cobro, en "Cuentas bancarias para transferencia", pon hasta 3 cuentas
tuyas (banco, tipo, numero, titular y cedula/RNC) y pulsa "Aplicar
precios y bancos en la app". El precio que se transfiere es el precio
visible en RD$ de cada plan.

El cliente ve tus cuentas en la app publica > Ajustes > Planes y pagos >
Pagar por transferencia bancaria, transfiere, y reporta con el numero de
referencia o una foto/PDF del comprobante. El pago queda "Pendiente de
aprobacion" en Configuracion > Pagos recibidos; cuando veas el deposito
en tu banco pulsa "Aprobar y activar" y su plan se activa sumando los
dias. Si el deposito no llego, pulsa "Rechazar".

## Mes gratis y vencimiento

Cada cliente nuevo entra con un solo mes gratis, contado desde su primer
ingreso. El mes queda guardado en el servidor: borrar su ficha en la
privada no le regala otro. Al vencer, puede seguir viendo y exportando
sus obras, pero no guardar cambios hasta renovar en Ajustes > Alquiler
de VIGIA. Si pagas antes de que venza, el alquiler se suma al tiempo que
le queda. Para activar a mano a un cliente que pago fuera de PayPal,
en Clientes cambia su plan (no Prueba gratuita), pon la fecha de
vencimiento y guarda.

## Respaldo

El servidor guarda una copia diaria comprimida en la misma base y
conserva las ultimas 3. En VIGIA ADMIN > Configuracion > Respaldo de
datos puedes crear una copia al momento y descargar el respaldo
completo en JSON. Descargalo una vez por semana y guardalo fuera de
Render.
