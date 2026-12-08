// POST /api/sos
// {
//   name, location: "lat,lon" | null,
//   recipients: [{ chatId, sig }],   // linked Telegram contacts
//   phones: ["98765 43210", ...],    // WhatsApp numbers
//   pin                              // app access code, needed for WhatsApp
// }
// -> { telegram: { sent, failed } | { error }, whatsapp: { sent, failed, errors } | { error } }

const {
    configured, tg, verify, send,
    whatsappConfigured, pinOk, waNumber, sendWhatsAppTemplate
} = require("./_lib");

const MAX_RECIPIENTS = 20;

// Light protection against a stolen access code being used to run up a
// bill: at most this many WhatsApp SOS requests per minute per instance.
const WA_REQUESTS_PER_MINUTE = 5;
const recentWhatsAppRequests = [];

function whatsappRateLimited() {
    const now = Date.now();
    while (recentWhatsAppRequests.length && now - recentWhatsAppRequests[0] > 60000) {
        recentWhatsAppRequests.shift();
    }
    if (recentWhatsAppRequests.length >= WA_REQUESTS_PER_MINUTE) return true;
    recentWhatsAppRequests.push(now);
    return false;
}

async function sendTelegram(list, name, location, time) {
    if (!configured()) return { error: "Telegram alerts are not set up on the server" };

    const seen = new Set();
    const recipients = list.slice(0, MAX_RECIPIENTS).filter(r => {
        if (!r) return false;
        const id = String(r.chatId);
        if (!/^-?\d{1,20}$/.test(id) || seen.has(id) || !verify(id, r.sig)) return false;
        seen.add(id);
        return true;
    });

    if (!recipients.length) return { error: "No linked Telegram contacts" };

    const text =
        "🚨 SOS EMERGENCY 🚨\n" +
        name + " pressed the SOS button in START SAFE WALK and may need help.\n\n" +
        (location
            ? "📍 Location: https://maps.google.com/?q=" + location + "\n"
            : "📍 Their location could not be found.\n") +
        "🕒 " + time + " (IST)\n\n" +
        "Call them now. If you cannot reach them, call 112.";

    const results = await Promise.all(recipients.map(async r => {
        try {
            await tg("sendMessage", { chat_id: r.chatId, text });
            if (location) {
                const [latitude, longitude] = location.split(",").map(Number);
                await tg("sendLocation", { chat_id: r.chatId, latitude, longitude })
                    .catch(() => {});
            }
            return true;
        } catch (e) {
            return false;
        }
    }));

    const sent = results.filter(Boolean).length;
    return { sent, failed: recipients.length - sent };
}

async function sendWhatsApp(list, pin, name, location, time) {
    if (!whatsappConfigured()) return { error: "WhatsApp alerts are not set up on the server" };
    if (!pinOk(pin)) return { error: "wrong or missing app access code" };
    if (whatsappRateLimited()) return { error: "too many SOS requests, wait a minute" };

    const normalised = list.slice(0, MAX_RECIPIENTS).map(waNumber);
    const invalid = normalised.filter(n => !n).length;
    const numbers = [...new Set(normalised.filter(Boolean))];

    if (!numbers.length) return { error: "no valid phone numbers" };

    const where = location
        ? "https://maps.google.com/?q=" + location
        : "not available";

    const errors = [];
    const results = await Promise.all(numbers.map(async number => {
        try {
            await sendWhatsAppTemplate(number, [name, where, time + " IST"]);
            return true;
        } catch (e) {
            errors.push("+" + number + ": " + e.message);
            return false;
        }
    }));

    const sent = results.filter(Boolean).length;
    return { sent, failed: numbers.length - sent + invalid, errors };
}

module.exports = async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

    const body = req.body && typeof req.body === "object" ? req.body : {};

    const name = String(body.name || "").trim().slice(0, 40) || "Your contact";

    const location =
        typeof body.location === "string" &&
        /^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/.test(body.location)
            ? body.location
            : null;

    const recipients = Array.isArray(body.recipients) ? body.recipients : [];
    const phones = Array.isArray(body.phones) ? body.phones : [];

    if (!recipients.length && !phones.length) {
        return send(res, 400, { error: "No contacts to alert." });
    }

    const time = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });

    const [telegram, whatsapp] = await Promise.all([
        recipients.length ? sendTelegram(recipients, name, location, time) : null,
        phones.length ? sendWhatsApp(phones, body.pin, name, location, time) : null
    ]);

    send(res, 200, { telegram, whatsapp });
};
