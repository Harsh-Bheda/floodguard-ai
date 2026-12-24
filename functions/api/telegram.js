export async function onRequestPost(context) {
  try {
    const botToken = context.env.TELEGRAM_BOT_TOKEN;
    const chatId = context.env.TELEGRAM_CHAT_ID;

    if (!botToken || !chatId) {
      return new Response(
        JSON.stringify({ error: "Telegram credentials are not configured" }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const { location, severity, message } = await context.request.json();

    if (!message) {
      return new Response(
        JSON.stringify({ error: "Alert message is required" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }

    const formattedAlert = [
      `🚨 *FLOODGUARD AI EMERGENCY ALERT*`,
      `📍 *Location:* ${location || "Unspecified Area"}`,
      `⚠️ *Severity Score:* ${severity || "N/A"}/10`,
      ``,
      message,
    ].join("\n");

    const telegramResponse = await fetch(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: formattedAlert,
          parse_mode: "Markdown",
        }),
      }
    );

    const data = await telegramResponse.json();
    return new Response(JSON.stringify(data), {
      status: telegramResponse.status,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
