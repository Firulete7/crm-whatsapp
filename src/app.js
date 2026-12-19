import { readFileSync } from 'node:fs'
import { createBot, createProvider, createFlow, addKeyword, EVENTS } from '@builderbot/bot'
import { MemoryDB as Database } from '@builderbot/bot'
import { BaileysProvider as Provider } from '@builderbot/provider-baileys'
import { registrarMensaje, marcarPendiente, registrarError, montarPanel, botPausado, esperarRespuesta } from './panel.js'; import { montarConexion } from './conexion.js'
import { montarCrm } from './crm/rutas.js'
import { procesarEntrante } from './crm/motor.js'
import { quitarCodigo } from './crm/meta.js'

// Carga las variables del archivo .env (clave de DeepSeek, etc.)
try {
    process.loadEnvFile('.env')
} catch {
    console.warn('No se encontró el archivo .env')
}

const PORT = process.env.PORT ?? 3008
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY
const DEEPSEEK_MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-flash'
// Número al que el bot te avisa cuando no sabe algo (formato internacional, solo dígitos)
const OWNER_NUMBER = String(process.env.OWNER_NUMBER ?? '').replace(/\D/g, '')
// Nombre de la persona o negocio que atiende (aparece en los mensajes del bot)
const OWNER_NAME = process.env.OWNER_NAME || 'nuestro equipo'

if (!DEEPSEEK_API_KEY) {
    console.error('⚠️  Falta DEEPSEEK_API_KEY en el archivo .env: el bot no va a poder responder.')
}

/* ------------------------------------------------------------------ */
/*  INFORMACIÓN DEL NEGOCIO: se edita en negocio.md                     */
/* ------------------------------------------------------------------ */
let NEGOCIO = ''
try {
    NEGOCIO = readFileSync('negocio.md', 'utf8').trim()
} catch {
    console.warn('⚠️  No se encontró negocio.md: copiá negocio.ejemplo.md y completalo. Mientras tanto, el bot deriva las consultas.')
}

const SYSTEM_PROMPT = `Sos el asistente virtual de WhatsApp de ${OWNER_NAME}. Respondés a clientes y posibles clientes.

INFORMACIÓN DEL NEGOCIO:
${NEGOCIO || 'Todavía no hay información cargada.'}

REGLAS:
- Respondé en español rioplatense, con tono cercano y profesional. Mensajes cortos, de 1 a 4 oraciones, aptos para WhatsApp.
- NUNCA inventes datos del negocio que no estén arriba: precios, planes, promociones, plazos exactos, clientes, resultados, garantías ni direcciones precisas.
- Nunca prometas resultados ni ventas.
- Si te preguntan, decí que sos el asistente virtual de ${OWNER_NAME}.
- Si no tenés información para responder con seguridad, si piden hablar con una persona, o si es un reclamo o un pago, respondé EXACTAMENTE y solo esto: [[NO_SE]]`

/* ------------------------------------------------------------------ */
/*  DeepSeek                                                           */
/* ------------------------------------------------------------------ */
const historial = new Map() // memoria corta de cada conversación (para dar contexto a la IA)
const MAX_MENSAJES = 12

async function preguntarADeepSeek(numero, texto) {
    const previo = historial.get(numero) ?? []
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }, ...previo, { role: 'user', content: texto }]

    const res = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify({ model: DEEPSEEK_MODEL, messages, temperature: 0.4, max_tokens: 400 }),
        signal: AbortSignal.timeout(30000),
    })

    if (!res.ok) {
        const detalle = await res.text()
        throw new Error(`DeepSeek respondió ${res.status}: ${detalle.slice(0, 300)}`)
    }

    const data = await res.json()
    const respuesta = data.choices?.[0]?.message?.content?.trim()
    if (!respuesta) throw new Error('DeepSeek devolvió una respuesta vacía')
    return respuesta
}

function guardarEnHistorial(numero, textoCliente, textoBot) {
    const previo = historial.get(numero) ?? []
    previo.push({ role: 'user', content: textoCliente }, { role: 'assistant', content: textoBot })
    historial.set(numero, previo.slice(-MAX_MENSAJES))
}

/* ------------------------------------------------------------------ */
/*  Aviso al dueño                                                     */
/* ------------------------------------------------------------------ */
async function avisarAlDueno(provider, ctx, mensaje, motivo) {
    if (!OWNER_NUMBER) return console.warn('Sin OWNER_NUMBER en .env: no se avisa al dueño. El chat queda pendiente en el CRM.')
    const nombre = ctx.name ?? ctx.pushName ?? ''
    const link = /^\d{8,15}$/.test(String(ctx.from)) ? `\nhttps://wa.me/${ctx.from}` : ''
    const aviso =
        `⚠️ El bot no supo responder\n\n` +
        `Cliente: +${ctx.from}${nombre ? ` (${nombre})` : ''}\n` +
        `Mensaje: "${mensaje}"\n` +
        `Motivo: ${motivo}${link}\n\n` +
        `Respóndele directamente desde WhatsApp.`

    try {
        await provider.sendMessage(OWNER_NUMBER, aviso, {})
    } catch (e1) {
        console.error('No se pudo avisar al dueño (intento 1):', e1?.message ?? e1)
        try {
            await provider.vendor.sendMessage(`${OWNER_NUMBER}@s.whatsapp.net`, { text: aviso })
        } catch (e2) {
            console.error('No se pudo avisar al dueño (intento 2):', e2?.message ?? e2)
        }
    }
}

/* ------------------------------------------------------------------ */
/*  Flujos                                                             */
/* ------------------------------------------------------------------ */
const esGrupo = (ctx) => String(ctx.key?.remoteJid ?? ctx.from ?? '').endsWith('@g.us')

// Cualquier mensaje de texto
const aiFlow = addKeyword(EVENTS.WELCOME).addAction(async (ctx, { flowDynamic, provider }) => {
    if (esGrupo(ctx)) return
    let texto = (ctx.body ?? '').trim()
    if (!texto) return

    const numero = ctx.from
    const nombre = ctx.name ?? ctx.pushName ?? ''
    registrarMensaje({ numero, nombre, rol: 'cliente', texto })

    // Si una persona está atendiendo a este cliente desde el panel, el bot no responde.
    if (botPausado(numero)) {
        esperarRespuesta(numero, 'El cliente escribió mientras el bot está pausado')
        return
    }

    // Automatizaciones del CRM (reglas, flujos, horario, bajas). Si responden, la IA no contesta.
    try {
        const enviar = (n, t) => provider.sendMessage(n, t, {})
        if (await procesarEntrante({ numero, texto, enviar })) return
    } catch (e) {
        console.error('Error en las automatizaciones del CRM:', e?.message ?? e)
    }

    texto = quitarCodigo(texto) || texto // el código del anuncio no le sirve a la IA
    try {
        const respuesta = await preguntarADeepSeek(numero, texto)

        if (respuesta.includes('[[NO_SE]]')) {
            const paraElCliente =
                `Gracias por tu consulta 🙌 Le paso tu mensaje a ${OWNER_NAME} para que te responda personalmente a la brevedad.`
            guardarEnHistorial(numero, texto, paraElCliente)
            registrarMensaje({ numero, rol: 'bot', texto: paraElCliente })
            marcarPendiente(numero, 'El asistente no tenía información para responder')
            await flowDynamic([{ body: paraElCliente }])
            await avisarAlDueno(provider, ctx, texto, 'El asistente no tenía información para responder')
            return
        }

        guardarEnHistorial(numero, texto, respuesta)
        registrarMensaje({ numero, rol: 'bot', texto: respuesta })
        await flowDynamic([{ body: respuesta }])
    } catch (error) {
        const detalle = error?.message ?? String(error)
        console.error('Error al responder:', detalle)
        const disculpa =
            `Disculpá, tuve un problema para responderte en este momento. Le aviso a ${OWNER_NAME} para que te escriba 🙌`
        registrarError(detalle)
        registrarMensaje({ numero, rol: 'bot', texto: disculpa })
        marcarPendiente(numero, 'Error técnico: ' + detalle)
        await flowDynamic([{ body: disculpa }])
        await avisarAlDueno(provider, ctx, texto, `Error técnico: ${detalle}`)
    }
})

// Audios, imágenes y otros archivos: el bot no los entiende, así que avisa
const manejarArchivo = async (ctx, { flowDynamic, provider }) => {
    if (esGrupo(ctx)) return
    const numero = ctx.from
    const nombre = ctx.name ?? ctx.pushName ?? ''
    const respuesta =
        `Por ahora solo puedo leer mensajes de texto 🙂 ¿Me contás por escrito tu consulta? También le aviso a ${OWNER_NAME}.`

    registrarMensaje({ numero, nombre, rol: 'cliente', texto: '[Audio, imagen o archivo]' })
    if (botPausado(numero)) {
        esperarRespuesta(numero, 'El cliente envió un archivo mientras el bot está pausado')
        return
    }
    registrarMensaje({ numero, rol: 'bot', texto: respuesta })
    marcarPendiente(numero, 'El cliente envió un audio, imagen o archivo')
    await flowDynamic([{ body: respuesta }])
    await avisarAlDueno(provider, ctx, '(audio, imagen o archivo)', 'El cliente envió algo que el bot no puede leer')
}
const mediaFlow = addKeyword(EVENTS.MEDIA).addAction(manejarArchivo)
const vozFlow = addKeyword(EVENTS.VOICE_NOTE).addAction(manejarArchivo)

/* ------------------------------------------------------------------ */
/*  Arranque                                                           */
/* ------------------------------------------------------------------ */
const main = async () => {
    const adapterFlow = createFlow([aiFlow, mediaFlow, vozFlow])

    // Versión de WhatsApp Web fijada a mano. Si vuelve a aparecer "ERROR AUTH" /
    // error 405, hay que actualizarla (ver la versión actual en https://wppconnect.io/whatsapp-versions/).
    const adapterProvider = createProvider(Provider, { version: [2, 3000, 1052983891] })
    montarConexion(adapterProvider); const adapterDB = new Database()

    const { httpServer } = await createBot({
        flow: adapterFlow,
        provider: adapterProvider,
        database: adapterDB,
    })

    // /panel redirige al CRM
    const enviarWhatsapp = (numero, texto) => adapterProvider.sendMessage(numero, texto, {})
    montarPanel(adapterProvider.server)

    // CRM: http://localhost:3008/crm
    montarCrm(adapterProvider.server, { enviar: enviarWhatsapp })

    httpServer(+PORT)
}

main()