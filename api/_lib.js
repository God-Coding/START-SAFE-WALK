// Shared helpers for the Telegram SOS functions.
// Files starting with "_" are not exposed as routes by Vercel.

const crypto = require("crypto");

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SECRET = process.env.LINK_SECRET;

function configured() {
    return Boolean(TOKEN && SECRET);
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

module.exports = { configured, tg, sign, verify, send, notConfigured };
