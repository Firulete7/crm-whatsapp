/* ================================================================== */
/*  Base de datos del CRM (archivo data/crm.db, SQLite integrado en     */
/*  Node). Los mensajes siguen en data/conversaciones.json (panel.js);   */
/*  acá viven usuarios, sesiones, contactos y respuestas rápidas.        */
/* ================================================================== */
import fs from 'node:fs'
import path from 'node:path'

// Node avisa que SQLite es "experimental": se silencia solo ese aviso.
const emitirOriginal = process.emitWarning
process.emitWarning = function (aviso, ...resto) {
    const texto = typeof aviso === 'string' ? aviso : aviso?.message
    if (String(texto ?? '').includes('SQLite')) return
    return emitirOriginal.call(process, aviso, ...resto)
}
const { DatabaseSync } = await import('node:sqlite')

const DIR = path.resolve('data')
fs.mkdirSync(DIR, { recursive: true })

export const db = new DatabaseSync(path.join(DIR, 'crm.db'))

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    clave       TEXT NOT NULL,
    rol         TEXT NOT NULL CHECK (rol IN ('admin', 'agente')),
    activo      INTEGER NOT NULL DEFAULT 1,
    creado      TEXT NOT NULL,
    ultimo_acceso TEXT
);

CREATE TABLE IF NOT EXISTS sesiones (
    token_hash  TEXT PRIMARY KEY,
    usuario_id  INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    vence       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contactos (
    numero      TEXT PRIMARY KEY,
    nombre      TEXT NOT NULL DEFAULT '',
    etapa       TEXT NOT NULL DEFAULT 'nuevo'
                CHECK (etapa IN ('nuevo', 'contactado', 'calificado', 'ganado', 'perdido')),
    etiquetas   TEXT NOT NULL DEFAULT '[]',
    vip         INTEGER NOT NULL DEFAULT 0,
    notas       TEXT NOT NULL DEFAULT '',
    origen      TEXT NOT NULL DEFAULT 'manual',
    creado      TEXT NOT NULL,
    actualizado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lecturas (
    numero      TEXT PRIMARY KEY,
    leido_hasta TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS respuestas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo      TEXT NOT NULL,
    texto       TEXT NOT NULL,
    fijada      INTEGER NOT NULL DEFAULT 0,
    creado      TEXT NOT NULL
);
`)

db.exec(`
CREATE TABLE IF NOT EXISTS ajustes (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS eventos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha      TEXT NOT NULL,
    usuario_id INTEGER,
    usuario    TEXT NOT NULL,
    tipo       TEXT NOT NULL,
    numero     TEXT,
    detalle    TEXT
);
CREATE INDEX IF NOT EXISTS eventos_fecha ON eventos (fecha);

CREATE TABLE IF NOT EXISTS cierres (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    turno       TEXT NOT NULL,
    inicio      TEXT NOT NULL,
    fin         TEXT NOT NULL,
    cajero_id   INTEGER,
    cajero      TEXT NOT NULL,
    ingreso     REAL NOT NULL DEFAULT 0,
    saldos      TEXT NOT NULL DEFAULT '[]',
    gastos      TEXT NOT NULL DEFAULT '[]',
    propinas    TEXT NOT NULL DEFAULT '[]',
    esperado    REAL NOT NULL,
    real        REAL NOT NULL,
    diferencia  REAL NOT NULL,
    notas       TEXT NOT NULL DEFAULT '',
    creado      TEXT NOT NULL,
    creado_por  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documentos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo      TEXT NOT NULL,
    categoria   TEXT NOT NULL DEFAULT '',
    contenido   TEXT NOT NULL DEFAULT '',
    actualizado TEXT NOT NULL,
    autor       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tablas_info (
    nombre      TEXT PRIMARY KEY,
    columnas    TEXT NOT NULL,
    filas       TEXT NOT NULL DEFAULT '[]',
    solo_admin  INTEGER NOT NULL DEFAULT 0,
    orden       INTEGER NOT NULL DEFAULT 0,
    actualizado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ranking_meses (
    mes    TEXT PRIMARY KEY,
    premio TEXT NOT NULL DEFAULT '',
    meta   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS archivos (
    id      TEXT PRIMARY KEY,
    nombre  TEXT NOT NULL,
    tipo    TEXT NOT NULL,
    tamano  INTEGER NOT NULL,
    publico INTEGER NOT NULL DEFAULT 0,
    creado  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS landings (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    slug        TEXT NOT NULL UNIQUE,
    estado      TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'publicada')),
    archivada   INTEGER NOT NULL DEFAULT 0,
    plantilla   TEXT NOT NULL DEFAULT 'blanco',
    bloques     TEXT NOT NULL DEFAULT '[]',
    pixel_id    TEXT NOT NULL DEFAULT '',
    color       TEXT NOT NULL DEFAULT '#0f766e',
    visitas     INTEGER NOT NULL DEFAULT 0,
    creado      TEXT NOT NULL,
    actualizado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ventas (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    numero        TEXT NOT NULL,
    nombre        TEXT NOT NULL DEFAULT '',
    concepto      TEXT NOT NULL DEFAULT '',
    monto         REAL NOT NULL,
    estado        TEXT NOT NULL DEFAULT 'por_verificar'
                  CHECK (estado IN ('por_verificar', 'confirmada', 'rechazada', 'reembolsada')),
    comprobante   TEXT,
    origen        TEXT NOT NULL DEFAULT '',
    notas         TEXT NOT NULL DEFAULT '',
    creado        TEXT NOT NULL,
    creado_por    TEXT NOT NULL,
    verificado_por TEXT,
    actualizado   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS difusiones (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT NOT NULL,
    mensaje       TEXT NOT NULL,
    filtro        TEXT NOT NULL DEFAULT '{}',
    estado        TEXT NOT NULL DEFAULT 'borrador'
                  CHECK (estado IN ('borrador', 'programada', 'enviando', 'pausada', 'terminada', 'cancelada')),
    programada    TEXT,
    intervalo_min INTEGER NOT NULL DEFAULT 20,
    intervalo_max INTEGER NOT NULL DEFAULT 45,
    tope_diario   INTEGER NOT NULL DEFAULT 150,
    creado        TEXT NOT NULL,
    creado_por    TEXT NOT NULL,
    terminado     TEXT
);

CREATE TABLE IF NOT EXISTS difusion_destinos (
    difusion_id INTEGER NOT NULL REFERENCES difusiones(id) ON DELETE CASCADE,
    numero      TEXT NOT NULL,
    nombre      TEXT NOT NULL DEFAULT '',
    estado      TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'enviado', 'error', 'omitido')),
    error       TEXT,
    enviado     TEXT,
    PRIMARY KEY (difusion_id, numero)
);

CREATE TABLE IF NOT EXISTS reglas (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    palabras    TEXT NOT NULL DEFAULT '[]',
    coincidencia TEXT NOT NULL DEFAULT 'contiene' CHECK (coincidencia IN ('contiene', 'exacta')),
    respuesta   TEXT NOT NULL,
    etiqueta    TEXT NOT NULL DEFAULT '',
    derivar     INTEGER NOT NULL DEFAULT 0,
    activa      INTEGER NOT NULL DEFAULT 1,
    usos        INTEGER NOT NULL DEFAULT 0,
    creado      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flujos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    disparador  TEXT NOT NULL DEFAULT 'palabra' CHECK (disparador IN ('palabra', 'primer_mensaje')),
    palabras    TEXT NOT NULL DEFAULT '[]',
    pasos       TEXT NOT NULL DEFAULT '[]',
    activo      INTEGER NOT NULL DEFAULT 0,
    usos        INTEGER NOT NULL DEFAULT 0,
    creado      TEXT NOT NULL,
    actualizado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flujo_estado (
    numero      TEXT PRIMARY KEY,
    flujo_id    INTEGER NOT NULL REFERENCES flujos(id) ON DELETE CASCADE,
    paso        INTEGER NOT NULL,
    actualizado TEXT NOT NULL
);
`)

// Columnas agregadas después de la primera versión
function agregarColumna(tabla, columna, definicion) {
    const existe = db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(tabla, columna)
    if (!existe) db.exec('ALTER TABLE ' + tabla + ' ADD COLUMN ' + columna + ' ' + definicion)
}
agregarColumna('contactos', 'opt_in', 'INTEGER NOT NULL DEFAULT 0')
agregarColumna('contactos', 'email', "TEXT NOT NULL DEFAULT ''")
agregarColumna('contactos', 'landing_id', 'INTEGER')
agregarColumna('landings', 'borrador', 'TEXT')            // bloques + ajustes sin publicar (JSON)
agregarColumna('landings', 'tema', "TEXT NOT NULL DEFAULT 'oscuro'")
agregarColumna('landings', 'seo', "TEXT NOT NULL DEFAULT '{}'")
agregarColumna('landings', 'meta', "TEXT NOT NULL DEFAULT '{}'") // token CAPI, código de prueba, objetivo… (el token nunca sale al navegador)
agregarColumna('landings', 'clics', 'INTEGER NOT NULL DEFAULT 0')
agregarColumna('landings', 'version', 'INTEGER NOT NULL DEFAULT 0')
agregarColumna('landings', 'publicada_en', 'TEXT')
db.exec(`
CREATE TABLE IF NOT EXISTS landing_clics (
    codigo     TEXT PRIMARY KEY,
    landing_id INTEGER NOT NULL,
    fecha      TEXT NOT NULL,
    fbc        TEXT NOT NULL DEFAULT '',
    fbp        TEXT NOT NULL DEFAULT '',
    ip         TEXT NOT NULL DEFAULT '',
    ua         TEXT NOT NULL DEFAULT '',
    origen_url TEXT NOT NULL DEFAULT '',
    numero     TEXT,
    usado      TEXT
);
CREATE INDEX IF NOT EXISTS idx_clics_landing ON landing_clics (landing_id, fecha);
CREATE TABLE IF NOT EXISTS capi_eventos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha      TEXT NOT NULL,
    landing_id INTEGER,
    evento     TEXT NOT NULL,
    event_id   TEXT NOT NULL,
    numero     TEXT,
    valor      REAL,
    estado     TEXT NOT NULL,
    detalle    TEXT
);
CREATE INDEX IF NOT EXISTS idx_capi_landing ON capi_eventos (landing_id, fecha);
`)
// clic = enlace del anuncio / botón de WhatsApp · formulario = datos del navegador al registrarse
agregarColumna('landing_clics', 'tipo', "TEXT NOT NULL DEFAULT 'clic'")

export const ahora = () => new Date().toISOString()

/* ---------- Ajustes (clave → valor JSON) ---------- */
export function leerAjuste(clave, porDefecto) {
    const f = db.prepare('SELECT valor FROM ajustes WHERE clave = ?').get(clave)
    if (!f) return porDefecto
    try {
        const v = JSON.parse(f.valor)
        return porDefecto && typeof porDefecto === 'object' && !Array.isArray(porDefecto) ? { ...porDefecto, ...v } : v
    } catch {
        return porDefecto
    }
}
export function guardarAjuste(clave, valor) {
    db.prepare('INSERT INTO ajustes (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor').run(
        clave,
        JSON.stringify(valor)
    )
}

/** Ejecuta fn dentro de una transacción (si ya hay una abierta, se suma a esa). */
let profundidad = 0
export function transaccion(fn) {
    if (profundidad > 0) return fn()
    db.exec('BEGIN')
    profundidad++
    try {
        const r = fn()
        db.exec('COMMIT')
        return r
    } catch (e) {
        db.exec('ROLLBACK')
        throw e
    } finally {
        profundidad--
    }
}
