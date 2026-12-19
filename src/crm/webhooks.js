/* ================================================================== */
/*  Webhooks salientes: avisa a otra app (Zapier, Make, n8n, tu propio   */
/*  servidor) cuando pasa algo en el CRM. Firma con HMAC-SHA256.         */
/* ================================================================== */
import crypto from 'node:crypto'
import { leerAjuste, guardarAjuste } from './db.js'

export function secretoWebhook() {
    let s = leerAjuste('webhook_secreto', null)
    if (!s) {
        s = crypto.randomBytes(24).toString('hex')
        guardarAjuste('webhook_secreto', s)
    }
    return s
}

export function dispararWebhook(evento, datos) {
    const url = leerAjuste('general', {}).webhookUrl
    if (!url || !/^https?:\/\//i.test(url)) return
    const cuerpo = JSON.stringify({ evento, fecha: new Date().toISOString(), datos })
    const firma = crypto.createHmac('sha256', secretoWebhook()).update(cuerpo).digest('hex')
    fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CRM-Firma': firma, 'X-CRM-Evento': evento },
        body: cuerpo,
        signal: AbortSignal.timeout(8000),
    }).catch((e) => console.error('Webhook ' + evento + ' falló:', e?.message ?? e))
}
