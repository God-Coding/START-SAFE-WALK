// POST /api/sos
// {
//   action: "sos" | "update" | "safe" | "test",
//   name, location: "lat,lon" | null, battery: 0-100 | null,
//   recipients: [{ chatId, sig, messageId? }]
// }
//
// sos    -> alert text + a live location pin (1 hour). Returns the pin's
//           message ids so the page can move it as the person moves.
// update -> moves the live location pins.
// safe   -> stops the live pins and tells everyone the person is safe.
// test   -> a test message, so links can be checked without an SOS.

const { configured, tg, verify, send, notConfigured } = require("./_lib");

const MAX_RECIPIENTS = 20;
const LIVE_SECONDS = 60 * 60;
const ACTIONS = ["sos", "update", "safe", "test"];

function parseLocation(value) {
    if (typeof value !== "string" ||
        !/^-?\d{1,2}(\.\d+)?,-?\d{1,3}(\.\d+)?$/.test(value)) return null;
    const [latitude, longitude] = value.split(",").map(Number);
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    return { text: value, latitude, longitude };
}

function validRecipients(list) {
    const seen = new Set();
    const valid = [];
    for (const r of (Array.isArray(list) ? list : []).slice(0, MAX_RECIPIENTS)) {
        if (!r) continue;
        const chatId = String(r.chatId);
        if (!/^-?\d{1,20}$/.test(chatId) || seen.has(chatId) || !verify(chatId, r.sig)) continue;
        seen.add(chatId);
        valid.push({
            chatId,
            messageId: Number.isInteger(r.messageId) ? r.messageId : null
        });
    }
    return valid;
}

function nowIST() {
    return new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " (IST)";
}

function sosText(name, location, battery) {
    return "🚨 SOS EMERGENCY 🚨\n" +
        name + " pressed the SOS button in START SAFE WALK and may need help.\n\n" +
        (location
            ? "📍 Location: https://maps.google.com/?q=" + location.text + "\n" +
              "The live map below follows them for the next hour.\n"
            : "📍 Their location could not be found.\n") +
        (battery !== null ? "🔋 Phone battery: " + battery + "%\n" : "") +
        "🕒 " + nowIST() + "\n\n" +
        "Call them now. If you cannot reach them, call 112.";
}

async function forEach(recipients, fn) {
    const results = await Promise.all(recipients.map(async r => {
        try {
            return { ok: true, value: await fn(r) };
        } catch (e) {
            return { ok: false, error: e.message };
        }
    }));
    return results;
}

module.exports = async (req, res) => {
    if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
    if (!configured()) return notConfigured(res);

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const action = ACTIONS.includes(body.action) ? body.action : "sos";
    const name = String(body.name || "").trim().slice(0, 40) || "Your contact";
    const location = parseLocation(body.location);
    const battery = Number.isInteger(body.battery) && body.battery >= 0 && body.battery <= 100
        ? body.battery : null;

    const recipients = validRecipients(body.recipients);
    if (!recipients.length) return send(res, 400, { error: "No linked Telegram contacts." });

    if (action === "sos") {
        const results = await forEach(recipients, async r => {
            await tg("sendMessage", { chat_id: r.chatId, text: sosText(name, location, battery) });
            if (!location) return null;
            try {
                const pin = await tg("sendLocation", {
                    chat_id: r.chatId,
                    latitude: location.latitude,
                    longitude: location.longitude,
                    live_period: LIVE_SECONDS
                });
                return pin.message_id;
            } catch (e) {
                return null;   // the text alert already went out
            }
        });
        const sent = results.filter(x => x.ok).length;
        return send(res, 200, {
            sent,
            failed: recipients.length - sent,
            live: recipients
                .map((r, i) => results[i].ok && results[i].value
                    ? { chatId: r.chatId, messageId: results[i].value } : null)
                .filter(Boolean)
        });
    }

    if (action === "update") {
        if (!location) return send(res, 400, { error: "Missing location." });
        const results = await forEach(recipients, async r => {
            if (!r.messageId) {
                // No pin yet (location was unknown at SOS time): drop one now.
                const pin = await tg("sendLocation", {
                    chat_id: r.chatId,
                    latitude: location.latitude,
                    longitude: location.longitude,
                    live_period: LIVE_SECONDS
                });
                return { chatId: r.chatId, messageId: pin.message_id };
            }
            await tg("editMessageLiveLocation", {
                chat_id: r.chatId,
                message_id: r.messageId,
                latitude: location.latitude,
                longitude: location.longitude
            }).catch(e => {
                // Not moved far enough to count as a change: not a failure.
                if (!/not modified/i.test(e.message)) throw e;
            });
            return null;
        });
        return send(res, 200, {
            updated: results.filter(x => x.ok).length,
            live: results.filter(x => x.ok && x.value).map(x => x.value)
        });
    }

    if (action === "safe") {
        const results = await forEach(recipients, async r => {
            if (r.messageId) {
                await tg("stopMessageLiveLocation", {
                    chat_id: r.chatId, message_id: r.messageId
                }).catch(() => {});
            }
            await tg("sendMessage", {
                chat_id: r.chatId,
                text: "✅ " + name + " has marked themselves SAFE.\n" +
                      "🕒 " + nowIST() + "\n" +
                      "Live location sharing has stopped."
            });
        });
        const sent = results.filter(x => x.ok).length;
        return send(res, 200, { sent, failed: recipients.length - sent });
    }

    // test
    const results = await forEach(recipients, r => tg("sendMessage", {
        chat_id: r.chatId,
        text: "🔔 Test alert from " + name + " (START SAFE WALK).\n" +
              "This is only a test, no action is needed. " +
              "If they press SOS, you will get their alert and live location here."
    }));
    const sent = results.filter(x => x.ok).length;
    send(res, 200, {
        sent,
        failed: recipients.length - sent,
        errors: results.filter(x => !x.ok).map(x => x.error)
    });
};
