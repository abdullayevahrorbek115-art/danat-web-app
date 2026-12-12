const { InlineKeyboard } = require("grammy");
const { data, save } = require("./db");
const { allAdmins } = require("./config");
const provider = require("./provider");
const { esc, fmt } = require("./util");
const { kindOf, targetLines } = require("./targets");
const { fmtAmt } = require("./currency");

const STATUS = {
  processing: "⏳ Jarayonda",
  pending: "⏳ Yetkazilmoqda",
  done: "✅ Bajarildi",
  failed: "❌ Bekor qilindi (pul qaytarilgan)",
};
const statusLabel = (s) => STATUS[s] || s;

async function safeSend(api, chatId, text, kb) {
  try {
    const extra = { parse_mode: "HTML" };
    if (kb) extra.reply_markup = kb;
    await api.sendMessage(chatId, text, extra);
  } catch (e) {
    console.error("Xabar yuborilmadi:", chatId, e.description || e.message);
  }
}

// Sozlangan guruh/kanalga (tugmalarsiz) xabar yuboradi
async function notifyChat(api, text) {
  const chat = data().settings.ordersChat;
  if (chat) await safeSend(api, chat, text);
}

async function notifyAdmins(api, text, kb, chatText) {
  for (const id of allAdmins()) await safeSend(api, id, text, kb);
  await notifyChat(api, chatText || text);
}

// masked=true — guruh/kanalga: e-mail, ID va hamyon qisman yashiriladi
function adminOrderText(o, masked = false) {
  const u = data().users[o.userId] || {};
  const buyer = masked
    ? `👤 ${esc(u.name || "")}`
    : `👤 ${esc(u.name || "")} ${u.username ? "@" + esc(u.username) : ""} (<code>${o.userId}</code>)`;
  return [
    `🆕 <b>Buyurtma #${o.id}</b>`,
    buyer,
    `🎮 ${esc(o.gameName)} — ${esc(o.pkgName)}`,
    `💵 ${fmt(o.price)}`,
    ...targetLines(o, masked),
  ].join("\n");
}

const orderKb = (id) =>
  new InlineKeyboard()
    .text("✅ Bajarildi", `a:od:${id}`)
    .text("❌ Bekor qilish", `a:oc:${id}`)
    .row()
    .text("📝 Nik / izoh yozish", `a:on:${id}`);

// Telegram gift: bot o'zining Stars balansidan yuboradi
async function sendTelegramGift(api, order) {
  try {
    await api.raw.sendGift({ user_id: order.recipientId, gift_id: order.giftId });
    return { ok: true, ref: "telegram-gift" };
  } catch (e) {
    // Telegram aniq rad etdi -> pul qaytadi. Tarmoq xatosi / 5xx -> natija noaniq (pastda ushlanadi)
    if (e.error_code && e.error_code < 500) return { ok: false, error: e.description || e.message };
    throw e;
  }
}

// To'lov cheki / kripto to'lov xabari (rasm bo'lsa rasm bilan, bo'lmasa matn)
function topupCaption(t) {
  const u = data().users[t.userId] || {};
  const lines = [
    `💳 To'lov #${t.id}`,
    `👤 ${u.name || ""} ${u.username ? "@" + u.username : ""} (ID: ${t.userId})`,
    `💵 ${fmt(t.amount)}`,
  ];
  if (t.currency) {
    lines.push(`💱 ${fmtAmt(t.curAmount)} ${t.currency} (kurs: 1 ${t.currency} = ${fmt(t.rate)})`);
    lines.push(`🕓 So'rov: ${new Date(t.createdAt).toLocaleString("ru-RU", { timeZone: "Asia/Tashkent" })}`);
    if (t.txHash) lines.push(`🔗 Hash: ${t.txHash}`);
    lines.push("⚠️ Avval hamyoningizga tushganini tekshiring, so'ng tasdiqlang.");
  }
  return lines.join("\n");
}

async function sendTopup(api, chatId, t, kb) {
  const extra = kb ? { reply_markup: kb } : {};
  if (t.fileId) return api.sendPhoto(chatId, t.fileId, { caption: topupCaption(t), ...extra });
  return api.sendMessage(chatId, topupCaption(t), extra);
}

// Buyurtmani yetkazishni boshlaydi (avtomatik yoki adminga yuboradi)
async function processOrder(api, order) {
  const game = data().games.find((g) => g.id === order.gameId);
  const pkg = data().packages.find((p) => p.id === order.pkgId);
  let r;
  try {
    const kind = kindOf(order);
    if (kind === "gift") r = await sendTelegramGift(api, order);
    else if (["id", "account", "email"].includes(kind)) r = await provider.deliver(order, game, pkg);
    else r = { ok: true, manual: true }; // kripto: admin qo'lda yuboradi
  } catch (e) {
    console.error("deliver xatosi:", e.message);
    // Natija noaniq (tarmoq xatosi, vaqt tugashi, 5xx): provayder buyurtmani bajargan bo'lishi mumkin,
    // shuning uchun pul qaytarilmaydi — adminga qo'lda tekshirish uchun beriladi.
    r = { ok: true, manual: true };
    await notifyAdmins(
      api,
      `⚠️ Buyurtma #${order.id}: provayderdan aniq javob olinmadi (${esc(e.message)}). Avval buyurtma bajarilgan-bajarilmaganini tekshiring, so'ng "Bajarildi" yoki "Bekor qilish" ni bosing.`
    );
  }

  if (r.ok && r.manual) {
    order.status = "pending";
    save();
    await safeSend(
      api,
      order.userId,
      `📨 Buyurtma #${order.id} qabul qilindi. Tez orada yetkaziladi, tayyor bo'lganda xabar beramiz.`
    );
    await notifyAdmins(api, adminOrderText(order), orderKb(order.id), adminOrderText(order, true));
  } else if (r.ok) {
    await completeOrder(api, order, r.ref);
  } else {
    await cancelOrder(api, order);
    await notifyAdmins(
      api,
      `⚠️ Buyurtma #${order.id} provayder tomonidan rad etildi: ${esc(r.error || "sabab ko'rsatilmagan")}\nPul mijozga qaytarildi.`
    );
  }
}

async function completeOrder(api, order, ref) {
  if (order.status === "done" || order.status === "failed") return false;
  order.status = "done";
  order.ref = ref || "";
  order.doneAt = Date.now();
  save();
  const head = (masked) => [
    `✅ <b>Buyurtma #${order.id} bajarildi!</b>`,
    `🎮 ${esc(order.gameName)} — ${esc(order.pkgName)}`,
    `💵 ${fmt(order.price)}`,
    ...targetLines(order, masked),
  ].join("\n");
  await safeSend(api, order.userId, head(false) + "\n\nRahmat! 🙌");
  await notifyChat(api, head(true));
  return true;
}

// Pulni qaytarib, buyurtmani bekor qiladi
async function cancelOrder(api, order) {
  if (order.status === "done" || order.status === "failed") return false;
  const u = data().users[order.userId];
  if (u) u.balance += order.price;
  order.status = "failed";
  save();
  await safeSend(
    api,
    order.userId,
    `❌ Buyurtma #${order.id} bajarilmadi. ${fmt(order.price)} balansingizga qaytarildi.`
  );
  return true;
}

module.exports = {
  processOrder,
  completeOrder,
  cancelOrder,
  notifyAdmins,
  notifyChat,
  safeSend,
  sendTopup,
  adminOrderText,
  orderKb,
  statusLabel,
};
