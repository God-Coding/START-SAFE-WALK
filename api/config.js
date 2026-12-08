// GET /api/config -> { botUsername, whatsapp }
// botUsername is null when Telegram is not set up; whatsapp says whether
// automatic WhatsApp alerts are set up on the server.

const { configured, whatsappConfigured, tg, send } = require("./_lib");

let botUsername = null;

module.exports = async (req, res) => {
    let telegramError = null;

    if (configured() && !botUsername) {
        try {
            botUsername = (await tg("getMe")).username;
        } catch (error) {
            telegramError = "Could not reach Telegram: " + error.message;
        }
    }

    send(res, 200, {
        botUsername: configured() ? botUsername : null,
        telegramError,
        whatsapp: whatsappConfigured()
    });
};
