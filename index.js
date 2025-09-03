// index.js
const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");

// init client
const client = new Client({ authStrategy: new LocalAuth() });

client.on("qr", (qr) => qrcode.generate(qr, { small: true }));
client.on("ready", () => {
  console.log("✅ Bot is online and ready!");
  console.log("Bot ID:", client.info?.wid?._serialized);
});

// ===== CONFIG =====
// tightened spam rules
const spamRules = [
  { max: 2, window: 1000 },   // >2 msgs in 1 sec
  { max: 3, window: 3000 },   // >8 msgs in 3 sec
  { max: 15, window: 10000 }, // >15 msgs in 10 sec
];
const TRACK_WINDOW_MS = 15000; // keep 15s of history
// ===================

const spamMap = new Map(); // Map<chatId, Map<senderId, [timestamps]>>

// Utility
const short = (text, n = 80) => (text && text.length > n ? text.slice(0, n) + "..." : text);

client.on("message", async (msg) => {
  try {
    const chat = await msg.getChat();
    const sender = msg.author || msg.from; // in group, msg.author exists

    // ✅ Always log every message
    console.log(
      `[MESSAGE] chat: "${chat.name}" (${chat.id._serialized}) | sender: ${sender} | body: "${short(msg.body)}"`
    );

    if (!chat.isGroup) return; // spam rules only apply in groups

    const chatId = chat.id._serialized;
    const now = Date.now();

    // init spam tracking
    if (!spamMap.has(chatId)) spamMap.set(chatId, new Map());
    const chatSpam = spamMap.get(chatId);
    if (!chatSpam.has(sender)) chatSpam.set(sender, []);
    const timestamps = chatSpam.get(sender);

    // record timestamp
    timestamps.push(now);
    while (timestamps.length && now - timestamps[0] > TRACK_WINDOW_MS) timestamps.shift();

    // check against spam rules
    for (let rule of spamRules) {
      const count = timestamps.filter((ts) => now - ts < rule.window).length;
      if (count > rule.max) {
        console.log(`[SPAM DETECTED] ${sender} => ${count} msgs in ${rule.window}ms`);

        const spammerContact = await client.getContactById(sender).catch(() => null);
        const participant = chat.participants.find((p) => p.id._serialized === sender);
        const spammerIsAdmin = participant && participant.isAdmin;

        if (spammerIsAdmin) {
          // ⚠️ Admin spamming → warn instead of remove

          console.log(`[SPAMMER IS ADMIN] ${spammerIsAdmin}`);
          const mentionArr = spammerContact ? [spammerContact] : [];
          const mentionText = spammerContact
            ? `@${spammerContact.id._serialized.split("@")[0]}`
            : "@admin";
          await chat.sendMessage(
            `${mentionText} is sending too many messages — ⚠️ warning!`,
            { mentions: mentionArr }
          );
        } else {

            const freshChat = await client.getChatById(chat.id._serialized);

            const botIsAdmin = freshChat.participants.some(
              (p) => p.id._serialized === client.info?.wid?._serialized && p.isAdmin
            );

          console.log(`[BOT IS ADMIN] ${botIsAdmin}`);
          if (!botIsAdmin) {
            await chat.sendMessage("❌ I’m not an admin, can’t remove spammers.");
          } else {
            try {
              await chat.removeParticipants([sender]);
              if (spammerContact) {
                await chat.sendMessage(
                  `🚫 Removed @${spammerContact.id._serialized.split("@")[0]} for spamming.`,
                  { mentions: [spammerContact] }
                );
              } else {
                await chat.sendMessage("🚫 Removed a spammer.");
              }
            } catch (err) {
              console.error("Failed to remove participant:", err);
              await chat.sendMessage("❌ Failed to remove spammer.");
            }
          }
        }

        // reset sender’s counter
        chatSpam.set(sender, []);
        break;
      }
    }

    // === ADMIN KICK COMMAND ===
    if (msg.body.startsWith("!kick")) {
      const parts = msg.body.split(/\s+/);
      const number = parts[1];
      if (!number) return msg.reply("❌ Usage: !kick 2348012345678");

      const senderContact = await msg.getContact();
      const isSenderAdmin = chat.participants.find(
        (p) => p.id._serialized === senderContact.id._serialized && p.isAdmin
      );
      if (!isSenderAdmin) return msg.reply("⚠️ Only admins can use this command.");

      const botIsAdmin = chat.participants.find(
        (p) => p.id._serialized === client.info?.wid?._serialized && p.isAdmin
      );
      if (!botIsAdmin) return msg.reply("⚠️ I need to be admin to remove members.");

      const userId = number.includes("@") ? number : `${number}@c.us`;
      try {
        await chat.removeParticipants([userId]);
        msg.reply(`✅ Removed ${number} from the group.`);
      } catch (err) {
        console.error("Manual kick failed:", err);
        msg.reply("❌ Failed to remove user (maybe admin or invalid number).");
      }
    }
  } catch (err) {
    console.error("Message handler error:", err);
  }
});

client.initialize();
