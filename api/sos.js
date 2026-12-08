// POST /api/sos  { name, location: "lat,lon" | null, recipients: [{ chatId, sig }] }
// Sends the SOS alert and a location pin to each linked Telegram contact.

const { configured, tg, verify, send, notConfigured } = require("./_lib");

const MAX_RECIPIENTS = 20;

module.exports = async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
    if (!configured()) return notConfigured(res);

    const body = req.body && typeof req.body === "object" ? req.body : {};

    const name = String(body.name || "").trim().slice(0, 40) || "Your contact";

    const location =
        typeof body.location === "string" &&
        /^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/.test(body.location)
            ? body.location
            : null;

    const seen = new Set();
    const recipients = (Array.isArray(body.recipients) ? body.recipients : [])
        .slice(0, MAX_RECIPIENTS)
        .filter(r => {
            if (!r) return false;
            const id = String(r.chatId);
            if (!/^-?\d{1,20}$/.test(id) || seen.has(id) || !verify(id, r.sig)) return false;
            seen.add(id);
            return true;
        });

    if (!recipients.length) {
        return send(res, 400, { error: "No linked Telegram contacts." });
    }

    const time = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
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
    send(res, 200, { sent, failed: recipients.length - sent });
};
