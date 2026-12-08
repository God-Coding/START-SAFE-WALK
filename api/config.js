// GET /api/config -> { botUsername } so the page can build invite links.

const { configured, tg, send, notConfigured } = require("./_lib");

let botUsername = null;

module.exports = async (req, res) => {
    if (!configured()) return notConfigured(res);
    try {
        if (!botUsername) botUsername = (await tg("getMe")).username;
        send(res, 200, { botUsername });
    } catch (error) {
        send(res, 502, { error: "Could not reach Telegram: " + error.message });
    }
};
