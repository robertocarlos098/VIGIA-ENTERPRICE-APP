/* Configuracion publica de VIGIA.
   Cuando el backend sirve la app, este archivo se genera desde las
   variables de entorno de Render: SUPABASE_URL y SUPABASE_ANON_KEY.
   La clave anon/publishable es publica por diseno. Ningun secreto del
   administrador ni de la base de datos va aqui. */
window.VIGIA_CONFIG = window.VIGIA_CONFIG || {
  supabaseUrl: '',
  supabaseAnonKey: '',
  apiUrl: '',
  registroAbierto: true,
  mesesGratis: 1
};
