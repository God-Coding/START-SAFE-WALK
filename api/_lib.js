// Shared helpers for the SOS functions (Telegram and WhatsApp).
// Files starting with "_" are not exposed as routes by Vercel.

const crypto = require("crypto");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SECRET = process.env.LINK_SECRET;

const WA_TOKEN = process.env.WHATSAPP_TOKEN;
const WA_PHONE_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;
const WA_TEMPLATE = process.env.WHATSAPP_TEMPLATE || "sos_alert";
const WA_LANG = process.env.WHATSAPP_TEMPLATE_LANG || "en";
const GRAPH = "https://graph.facebook.com/" + (process.env.GRAPH_VERSION || "v23.0");
const APP_PIN = process.env.APP_PIN;

function configured() {
    return Boolean(TOKEN && SECRET);
}

function whatsappConfigured() {
    return Boolean(WA_TOKEN && WA_PHONE_ID && APP_PIN);
}

// WhatsApp messages cost money, so sending needs the app access code.
function pinOk(pin) {
    if (!APP_PIN || typeof pin !== "string" || !pin) return false;
    const a = crypto.createHash("sha256").update(pin.trim()).digest();
    const b = crypto.createHash("sha256").update(APP_PIN).digest();
    return crypto.timingSafeEqual(a, b);
}

// International format, digits only. 10-digit numbers are treated as Indian.
function waNumber(phone) {
    let digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    if (digits.length === 10) digits = "91" + digits;
    return /^\d{11,15}$/.test(digits) ? digits : null;
}

// Template parameters may not contain newlines, tabs or 4+ spaces in a row.
function waParam(text) {
    return String(text)
        .replace(/[\r\n\t]+/g, " ")
        .replace(/ {4,}/g, "   ")
        .trim()
        .slice(0, 200) || "-";
}

async function sendWhatsAppTemplate(to, params) {
    const response = await fetch(`${GRAPH}/${WA_PHONE_ID}/messages`, {
        method: "POST",
        headers: {
            Authorization: "Bearer " + WA_TOKEN,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({
            messaging_product: "whatsapp",
            to,
            type: "template",
            template: {
                name: WA_TEMPLATE,
                language: { code: WA_LANG },
                components: [{
                    type: "body",
                    parameters: params.map(p => ({ type: "text", text: waParam(p) }))
                }]
            }
        })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
        const e = data.error || {};
        throw new Error(e.error_user_msg || e.message || "WhatsApp request failed (" + response.status + ")");
    }
    return data;
}

async function tg(method, params) {
    const response = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params || {})
    });
    const data = await response.json();
    if (!data.ok) {
        const error = new Error(data.description || "Telegram request failed");
        error.code = data.error_code;
        throw error;
    }
    return data.result;
}

// A contact's chat id is only accepted together with this signature, which
// the server hands out once, when that contact has pressed Start on their
// own invite link. Without it, nobody can make the bot message other chats.
function sign(chatId) {
    return crypto.createHmac("sha256", SECRET)
        .update("chat:" + String(chatId))
        .digest("hex")
        .slice(0, 32);
}

function verify(chatId, sig) {
    if (typeof sig !== "string" || sig.length !== 32) return false;
    const expected = Buffer.from(sign(chatId));
    const given = Buffer.from(sig);
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

function send(res, status, body) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(body));
}

function notConfigured(res) {
    send(res, 503, { error: "Telegram alerts are not set up on the server yet." });
}

module.exports = {
    configured, tg, sign, verify, send, notConfigured,
    whatsappConfigured, pinOk, waNumber, waParam, sendWhatsAppTemplate
};
