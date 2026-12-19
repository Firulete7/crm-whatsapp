# CRM con bot de WhatsApp

Chats, contactos, ventas, cierre de caja, landings, difusiones y respuestas automáticas, en tu propia computadora.

## Qué necesitás

- **Computadora** con Windows, Mac o Linux, encendida mientras lo uses.
- **Node.js 22.13 o más nuevo**: descargá la versión LTS de https://nodejs.org
- **Clave de DeepSeek** (opcional): para que el bot responda con IA. Se crea en https://platform.deepseek.com y tiene costo por uso.
- **Un número de WhatsApp dedicado** (opcional al principio): no uses tu número personal.

Sin la clave y sin WhatsApp también podés entrar y probar las pantallas.

## Instalación

1. Descargá el proyecto (**Code → Download ZIP**) y descomprimilo.
2. Abrí una terminal dentro de esa carpeta.
3. Instalá los componentes (tarda unos minutos):

   ```
   npm ci --omit=dev
   ```

4. Creá tus archivos de configuración.

   Mac o Linux:

   ```
   cp .env.ejemplo .env
   cp negocio.ejemplo.md negocio.md
   ```

   Windows:

   ```
   copy .env.ejemplo .env
   copy negocio.ejemplo.md negocio.md
   ```

5. Completá `.env` (clave, teléfono que recibe avisos y nombre) y `negocio.md` (lo que el bot puede contar del negocio).
6. Arrancalo:

   ```
   npm start
   ```

7. Abrí http://localhost:3008/crm y creá el usuario administrador.

Para frenarlo, apretá `Ctrl + C` en la terminal. Si cambiás `.env` o `negocio.md`, reinicialo.

## Conectar WhatsApp

1. Con el CRM andando, abrí http://localhost:3008/panel/conexion
2. En el celular: **WhatsApp → Dispositivos vinculados → Vincular un dispositivo**.
3. Escaneá el QR.

**Importante:** usa una conexión no oficial (Baileys). WhatsApp puede suspender el número, sobre todo si se mandan mensajes masivos a personas que no escribieron antes.

Una vez conectado, el bot responde solo a quien escriba. En cada chat se puede pausar.

## Probar sin WhatsApp

- Crear contactos o importarlos desde un CSV.
- Cargar y confirmar una venta, y hacer un cierre de caja.
- Crear una landing en **Más → Landings** y verla en la vista previa.

## Qué no funciona en una computadora

Las landings y los enlaces para anuncios solo se abren en esa computadora. Para que los vea el público hacen falta un servidor, un dominio y https.

## Tus datos

Chats, contactos, ventas y usuarios quedan en la carpeta `data/`. Para hacer una copia de seguridad, frená el CRM y copiá `data/`, `.env` y `negocio.md`. **No compartas** esos archivos ni la carpeta `bot_sessions/`.

## Problemas comunes

| Qué pasa | Qué hacer |
|---|---|
| `No such built-in module: node:sqlite` | Actualizá Node.js a 22.13 o más nuevo. |
| `EADDRINUSE` | El puerto está ocupado: cerrá la otra copia o cambiá `PORT` en `.env`. |
| El bot no responde con IA | Revisá `DEEPSEEK_API_KEY` y el saldo de la cuenta. |
| No aparece el QR o da error 405 | Puede haber que actualizar la versión de WhatsApp Web en `src/app.js`. |

## Licencia

[MIT](LICENSE). Los componentes de terceros (BuilderBot, Baileys y otros) tienen sus propias licencias.
