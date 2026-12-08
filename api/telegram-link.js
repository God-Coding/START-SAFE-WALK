// GET /api/telegram-link?code=...&name=...
// Checks whether a contact has pressed Start on the invite link carrying
// this code. If so, returns their chat id and its signature, and tells the
// contact in Telegram that they are now linked.
//
// No database: it reads the bot's pending updates, which Telegram keeps for
// 24 hours, so a contact should press Start within a day of being invited.

const { configured, tg, sign, send, notConfigured } = require("./_lib");

const KEEP_SECONDS = 2 * 60 * 60;

module.exports = async (req, res) => {
    if (!configured()) return notConfigured(res);

    const code = String(req.query.code || "");
    const name = String(req.query.name || "").trim().slice(0, 40);

    if (!/^[A-Za-z0-9_-]{16,64}$/.test(code)) {
        return send(res, 400, { error: "Invalid invite code." });
    }

    try {
        const updates = await tg("getUpdates", {
            limit: 100,
            timeout: 0,
            allowed_updates: ["message"]
        });

        const match = updates.find(u =>
            u.message &&
            u.message.chat &&
            u.message.chat.type === "private" &&
            typeof u.message.text === "string" &&
            u.message.text.trim() === "/start " + code
        );

        // If the queue is full, drop updates older than two hours so newer
        // invites stay visible. Updates are in time order.
        if (updates.length === 100) {
            const cutoff = Date.now() / 1000 - KEEP_SECONDS;
            let lastOld = null;
            for (const u of updates) {
                const date = u.message ? u.message.date : 0;
                if (date >= cutoff) break;
                lastOld = u.update_id;
            }
            if (lastOld !== null) {
                await tg("getUpdates", { offset: lastOld + 1, limit: 1, timeout: 0 });
            }
        }

        if (!match) return send(res, 200, { linked: false });

        const chat = match.message.chat;
        const telegramName =
            [chat.first_name, chat.last_name].filter(Boolean).join(" ") ||
            chat.username || "Telegram user";

        try {
            await tg("sendMessage", {
                chat_id: chat.id,
                text: "✅ You are now an emergency contact for " +
                      (name || "a START SAFE WALK user") + ".\n" +
                      "If they press SOS, their alert and location will arrive here."
            });
        } catch (e) {
            // the link still works even if this confirmation fails
        }

        send(res, 200, {
            linked: true,
            chatId: String(chat.id),
            sig: sign(chat.id),
            telegramName
        });
    } catch (error) {
        send(res, 502, { error: "Could not reach Telegram: " + error.message });
    }
};
