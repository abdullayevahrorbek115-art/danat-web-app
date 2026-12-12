// Foydalanuvchi qismi: o'yin tanlash -> paket -> ID kiritish -> tekshirish -> to'lov -> yetkazish
const { Composer, Keyboard, InlineKeyboard } = require("grammy");
const { data, save, nextId } = require("./db");
const { esc, fmt, show, MENU } = require("./util");
const provider = require("./provider");
const { processOrder, notifyAdmins, notifyChat, statusLabel, sendTopup } = require("./orders");
const { NETWORKS, kindOf, validId, validEmail, validWallet, validAccount, targetLines } = require("./targets");
const cur = require("./currency");
const gifts = require("./giftsender");
const { allAdmins } = require("./config");
const payments = require("./payments");
const apiSvc = require("./api");

const user = new Composer();

const topButtons = () => (data().settings.buttons || []).filter((b) => !b.parent);

const mainKb = () => {
  const kb = new Keyboard()
    .text(MENU.shop)
    .text(MENU.bal)
    .row()
    .text(MENU.orders)
    .text(MENU.promo)
    .row()
    .text(MENU.ref)
    .text(MENU.help);
  if (apiSvc.enabled()) kb.row().text(MENU.api);
  // Admin paneldan qo'shilgan maxsus tugmalar (qatorda 2 tadan)
  // (ichki menyudagi tugmalar bu yerda ko'rinmaydi — ular menyu ichida chiqadi)
  topButtons().forEach((b, i) => {
    if (i % 2 === 0) kb.row();
    kb.text(b.label);
  });
  return kb.resized();
};

const reset = (ctx) => {
  ctx.session.step = null;
  ctx.session.tmp = {};
};
const CANCEL = "❌ Bekor qilish";
const cancelKb = () => new InlineKeyboard().text(CANCEL, "cancel");
const me = (ctx) => data().users[ctx.from.id];
const lookup = (pkgId) => {
  const pkg = data().packages.find((p) => p.id === Number(pkgId));
  const game = pkg && data().games.find((g) => g.id === pkg.gameId);
  return { pkg, game };
};

// ---------- O'yinlar va paketlar ----------
async function showGames(ctx) {
  const games = data().games.filter((g) => g.active);
  if (!games.length) return show(ctx, "Hozircha o'yinlar mavjud emas.");
  const kb = new InlineKeyboard();
  games.forEach((g) => kb.text(`${g.emoji} ${g.name}`, `g:${g.id}`).row());
  return show(ctx, "🎮 O'yinni tanlang:", kb);
}

user.callbackQuery("games", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showGames(ctx);
});

async function showGame(ctx, gameId) {
  const game = data().games.find((g) => g.id === Number(gameId));
  if (!game || !game.active) return show(ctx, "Bo'lim topilmadi yoki vaqtincha o'chirilgan.");
  const kind = kindOf(game);
  const list = data().packages.filter(
    (p) => p.gameId === game.id && p.active && !p.custom && (kind !== "gift" || p.giftId) && cur.priceOf(game, p) > 0
  );
  const kb = new InlineKeyboard();
  list.forEach((p) => {
    const out = p.delivery === "code" && !(p.stock || []).length;
    kb.text(`${p.name} — ${fmt(cur.priceOf(game, p))}${out ? " (tugagan)" : ""}`, `p:${p.id}`).row();
  });
  // Kripto: qo'lda miqdor kiritish (narx kursdan hisoblanadi)
  const sc = kind === "wallet" && game.curCode ? cur.find(game.curCode) : null;
  if (sc && sc.rate > 0) kb.text("✍️ Boshqa miqdor", `gx:${game.id}`).row();
  kb.text("⬅️ Orqaga", "games");
  const head = `${game.emoji} <b>${esc(game.name)}</b>\n`;
  await show(ctx, head + (list.length ? "Paketni tanlang:" : "Hozircha paketlar yo'q."), kb);
}

user.callbackQuery(/^g:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await showGame(ctx, ctx.match[1]);
});

user.callbackQuery(/^p:(\d+)$/, async (ctx) => {
  const { pkg, game } = lookup(ctx.match[1]);
  if (!pkg || !game || !pkg.active || !game.active || (kindOf(game) === "gift" && !pkg.giftId)) {
    return ctx.answerCallbackQuery({ text: "Bu paket hozir mavjud emas", show_alert: true });
  }
  if (pkg.delivery === "code") {
    if (!(pkg.stock || []).length) {
      return ctx.answerCallbackQuery({ text: "😔 Bu paket hozir tugagan. Keyinroq urinib ko'ring.", show_alert: true });
    }
    await ctx.answerCallbackQuery();
    ctx.session.step = "u:confirm";
    ctx.session.tmp = { pkgId: pkg.id, playerId: "" };
    const kb = new InlineKeyboard().text("✅ Tasdiqlash va to'lash", "buy").row().text("❌ Bekor", "cancel");
    return ctx.reply(
      `${game.emoji} <b>${esc(game.name)}</b> — ${esc(pkg.name)}\n💵 Narxi: <b>${fmt(pkg.price)}</b>\n\n🎟 To'lovdan so'ng kod <b>shu zahoti avtomatik</b> yuboriladi.`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  }
  await ctx.answerCallbackQuery();
  if (pkg.custom) return askCustomAmount(ctx, game);
  const price = cur.priceOf(game, pkg);
  if (!(price > 0)) return ctx.reply("Bu paket narxi hozircha belgilanmagan.");
  ctx.session.tmp = { pkgId: pkg.id };
  const kind = kindOf(game);
  const head = `${game.emoji} <b>${esc(game.name)}</b> — ${esc(pkg.name)}\n💵 ${fmt(price)}\n\n`;
  const html = { parse_mode: "HTML", reply_markup: cancelKb() };

  if (kind === "gift") {
    if (!gifts.ready()) {
      reset(ctx);
      return ctx.reply("😔 Gift yuborish hozircha mavjud emas. Keyinroq urinib ko'ring.");
    }
    ctx.session.step = "u:giftwho";
    const kb = new InlineKeyboard()
      .text("🙋 O'zimga", "gift:self")
      .text("👤 Do'stimga", "gift:friend")
      .row()
      .text(CANCEL, "cancel");
    return ctx.reply(head + "🎁 Gift kimga yuborilsin?", { parse_mode: "HTML", reply_markup: kb });
  }
  if (kind === "email") {
    ctx.session.step = "u:email";
    return ctx.reply(head + "📧 Akkauntingizning <b>e-mail</b> manzilini yuboring.\n⚠️ Parol yubormang!", html);
  }
  if (kind === "account") {
    ctx.session.step = "u:account";
    return ctx.reply(head + "🔑 Akkauntingizning <b>ID</b>, <b>e-mail</b> yoki <b>username</b> ini yuboring.\n⚠️ Parol yubormang!", html);
  }
  if (kind === "wallet") {
    ctx.session.step = "u:wallet";
    return ctx.reply(head + `👛 <b>${esc(NETWORKS[game.network] || "")}</b> tarmog'idagi hamyon manzilingizni yuboring:`, html);
  }
  ctx.session.step = "u:id";
  return ctx.reply(
    head +
      (kind === "tg"
        ? "👤 Donat yuboriladigan <b>Telegram username</b> ni yuboring (masalan: <code>@username</code>):"
        : "🆔 O'yindagi <b>Player ID</b> raqamingizni yuboring:"),
    html
  );
});

// ---------- Telegram gift: qabul qiluvchi ----------
const fullName = (x) => [x.first_name, x.last_name].filter(Boolean).join(" ");

user.callbackQuery("gift:self", async (ctx) => {
  if (ctx.session.step !== "u:giftwho") {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
  }
  if (gifts.needsUsername() && !ctx.from.username) {
    return ctx.answerCallbackQuery({
      text: "Gift yuborish uchun Telegram sozlamalarida username o'rnating, so'ng qaytadan urinib ko'ring.",
      show_alert: true,
    });
  }
  await ctx.answerCallbackQuery();
  Object.assign(ctx.session.tmp, {
    recipientId: ctx.from.id,
    recipientName: fullName(ctx.from),
    recipientUsername: ctx.from.username || "",
  });
  await showConfirm(ctx);
});

user.callbackQuery("gift:friend", async (ctx) => {
  if (ctx.session.step !== "u:giftwho") {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
  }
  await ctx.answerCallbackQuery();
  ctx.session.step = "u:friend";
  await ctx.reply("👇 Pastdagi tugma orqali do'stingizni tanlang:", {
    reply_markup: {
      keyboard: [
        [{
          text: "👤 Do'stni tanlash",
          request_users: { request_id: 1, user_is_bot: false, max_quantity: 1, request_name: true, request_username: true },
        }],
        [{ text: CANCEL }],
      ],
      resize_keyboard: true,
      one_time_keyboard: true,
    },
  });
});

user.on("message:users_shared", async (ctx) => {
  if (ctx.session.step !== "u:friend") return;
  const f = ctx.message.users_shared.users[0];
  if (gifts.needsUsername() && !f.username) {
    await ctx.reply("❗️ Bu foydalanuvchida username yo'q, unga gift yubora olmayman. Username'i bor boshqa do'stni tanlang.");
    return;
  }
  Object.assign(ctx.session.tmp, {
    recipientId: f.user_id,
    recipientName: fullName(f) || String(f.user_id),
    recipientUsername: f.username || "",
  });
  await ctx.reply("✅ Do'st tanlandi.", { reply_markup: mainKb() });
  await showConfirm(ctx);
});

// ---------- Kripto sotib olish: qo'lda miqdor ----------
async function askCustomAmount(ctx, game) {
  const c = game.curCode ? cur.find(game.curCode) : null;
  if (!c || !(c.rate > 0)) return ctx.reply("Hozir qo'lda miqdor kiritib bo'lmaydi.");
  let pkg = data().packages.find((p) => p.gameId === game.id && p.custom);
  if (!pkg) {
    pkg = { id: nextId("pkg"), gameId: game.id, name: "Boshqa miqdor", price: 0, active: true, sku: "", custom: true };
    data().packages.push(pkg);
    save();
  }
  ctx.session.step = "u:buyamt";
  ctx.session.tmp = { pkgId: pkg.id };
  const unit = cur.priceOf(game, { coins: 1 });
  const min = Math.ceil((1000 / unit) * 1e6) / 1e6;
  await ctx.reply(
    `${game.emoji} <b>${esc(game.name)}</b>\n📈 1 ${esc(c.code)} = <b>${fmt(unit)}</b>\nMinimal: ${cur.fmtAmt(min)} ${esc(c.code)}\n\nNecha ${esc(c.code)} kerak? Miqdorni yozing (masalan: <code>2.5</code>):`,
    { parse_mode: "HTML", reply_markup: cancelKb() }
  );
}

user.callbackQuery(/^gx:(\d+)$/, async (ctx) => {
  const game = data().games.find((g) => g.id === Number(ctx.match[1]));
  if (!game || !game.active || kindOf(game) !== "wallet") {
    return ctx.answerCallbackQuery({ text: "Bu bo'lim hozir mavjud emas", show_alert: true });
  }
  await ctx.answerCallbackQuery();
  await askCustomAmount(ctx, game);
});

user.callbackQuery("cancel", async (ctx) => {
  reset(ctx);
  await ctx.answerCallbackQuery({ text: "Bekor qilindi" });
  await show(ctx, "❌ Bekor qilindi.");
});

// ---------- ID tekshirish va tasdiqlash ----------
// Provayder nikni bersa, ID/akkaunt "topildi" deb ko'rsatiladi. Nik faqat provayderdan olinadi.
async function verifyAccount(ctx) {
  const s = ctx.session;
  const { pkg, game } = lookup(s.tmp.pkgId);
  if (!pkg || !game) {
    reset(ctx);
    await ctx.reply("Paket topilmadi, qaytadan boshlang.");
    return;
  }
  await ctx.reply("🔎 ID tekshirilmoqda...");
  let r;
  try {
    r = await provider.checkId(game, s.tmp.playerId, s.tmp.serverId);
  } catch (e) {
    console.error("checkId xatosi:", e.message);
    r = { ok: true, nickname: null };
  }
  if (!r.ok) {
    const kind = kindOf(game);
    s.step = { account: "u:account", email: "u:email" }[kind] || "u:id";
    delete s.tmp.playerId;
    delete s.tmp.serverId;
    delete s.tmp.email;
    await ctx.reply(
      kind === "tg" ? "❌ Bunday username topilmadi. To'g'ri username yuboring:" : "❌ Bunday akkaunt topilmadi. To'g'ri ma'lumot yuboring:",
      { reply_markup: cancelKb() }
    );
    return;
  }
  s.tmp.nickname = r.nickname || "";
  s.tmp.nickVerified = !!r.nickname;
  await showConfirm(ctx);
}

const pkgName = (game, pkg, tmp) => (pkg.custom ? `${cur.fmtAmt(tmp.coins)} ${game.curCode}` : pkg.name);

async function showConfirm(ctx) {
  const s = ctx.session;
  const { pkg, game } = lookup(s.tmp.pkgId);
  if (!pkg || !game) {
    reset(ctx);
    await ctx.reply("Paket topilmadi, qaytadan boshlang.");
    return;
  }
  s.step = "u:confirm";
  const kind = kindOf(game);
  const price = cur.priceOf(game, pkg, s.tmp.coins);
  s.tmp.price = price; // buyurtma paytida kurs o'zgargan bo'lsa, mijozga qayta ko'rsatiladi
  const warn =
    kind === "tg"
      ? "⚠️ Username to'g'riligini yaxshilab tekshiring — xato akkauntga yuborilgan Premium/Stars qaytarilmaydi."
      : kind === "id" || kind === "account" || kind === "email"
        ? "⚠️ ID avtomatik tekshirilmadi. To'g'riligini yaxshilab tekshiring — xato akkauntga yuborilgan donat qaytarilmaydi."
        : "⚠️ Ma'lumotlarni yaxshilab tekshiring — xato manzilga yuborilgan buyurtma qaytarilmaydi.";
  const lines = [
    `${game.emoji} <b>${esc(game.name)}</b> — ${esc(pkgName(game, pkg, s.tmp))}`,
    `💵 Narxi: <b>${fmt(price)}</b>`,
    ...targetLines({ ...s.tmp, kind, network: game.network }),
    "",
    s.tmp.nickVerified ? "✅ Akkaunt topildi. Tasdiqlaysizmi?" : warn,
  ];
  const kb = new InlineKeyboard()
    .text("✅ Tasdiqlash va to'lash", "buy")
    .row()
    .text("🔁 O'zgartirish", `p:${pkg.id}`)
    .text("❌ Bekor", "cancel");
  await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
}

// ---------- Sotib olish ----------
user.callbackQuery("buy", async (ctx) => {
  const s = ctx.session;
  if (s.step !== "u:confirm") {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
  }
  const { pkg, game } = lookup(s.tmp.pkgId);
  if (!pkg || !game || !pkg.active || !game.active) {
    reset(ctx);
    return ctx.answerCallbackQuery({ text: "Bu paket endi mavjud emas", show_alert: true });
  }
  if (pkg.delivery === "code" && !(pkg.stock || []).length) {
    reset(ctx);
    return ctx.answerCallbackQuery({ text: "😔 Bu paket hozirgina tugadi.", show_alert: true });
  }
  const kind = kindOf(game);
  if (pkg.delivery !== "code") {
    // Admin paket turini o'zgartirgan bo'lsa yoki ma'lumot to'liq bo'lmasa — qabul qilinmaydi
    const filled = {
      id: s.tmp.playerId, tg: s.tmp.playerId, account: s.tmp.playerId,
      email: s.tmp.email, wallet: s.tmp.wallet, gift: s.tmp.recipientId && pkg.giftId,
    };
    if (!filled[kind]) {
      reset(ctx);
      return ctx.answerCallbackQuery({ text: "Paket o'zgargan, qaytadan boshlang.", show_alert: true });
    }
    if (kind === "gift" && !gifts.ready()) {
      reset(ctx);
      return ctx.answerCallbackQuery({ text: "Gift yuborish hozircha mavjud emas.", show_alert: true });
    }
  }
  const price = cur.priceOf(game, pkg, s.tmp.coins);
  const pname = pkgName(game, pkg, s.tmp);
  if (!(price > 0)) {
    reset(ctx);
    return ctx.answerCallbackQuery({ text: "Narx hisoblanmadi, qaytadan boshlang.", show_alert: true });
  }
  if (pkg.delivery !== "code" && s.tmp.price !== undefined && price !== s.tmp.price) {
    await ctx.answerCallbackQuery({ text: "Kurs yangilandi — yangi narxni tekshiring", show_alert: true });
    return showConfirm(ctx);
  }
  const u = me(ctx);
  if (u.balance < price) {
    await ctx.answerCallbackQuery();
    const kb = new InlineKeyboard().text("💳 Hisobni to'ldirish", "topup");
    return show(
      ctx,
      `❗️ Balansingiz yetarli emas.\n\nKerak: ${fmt(price)}\nBalans: ${fmt(u.balance)}\nYetishmaydi: <b>${fmt(price - u.balance)}</b>`,
      kb
    );
  }

  // Ikki marta bosilishdan himoya: avval holatni tozalab, pulni yechamiz
  const tmp = s.tmp;
  reset(ctx);
  u.balance -= price;
  const order = {
    id: nextId("order"),
    userId: u.id,
    gameId: game.id,
    gameName: game.name,
    pkgId: pkg.id,
    pkgName: pname,
    price,
    kind,
    playerId: tmp.playerId || "",
    serverId: tmp.serverId || "",
    nickname: tmp.nickname || "",
    nickVerified: !!tmp.nickVerified,
    email: tmp.email || "",
    wallet: tmp.wallet || "",
    memo: tmp.memo || "",
    network: game.network || "",
    giftId: pkg.giftId || "",
    giftStars: pkg.giftStars || 0,
    recipientId: tmp.recipientId || 0,
    recipientName: tmp.recipientName || "",
    recipientUsername: tmp.recipientUsername || "",
    cost: pkg.cost || 0,
    status: "processing",
    createdAt: Date.now(),
  };
  data().orders.push(order);
  save();

  await ctx.answerCallbackQuery();
  await show(ctx, `⏳ Buyurtma #${order.id} qabul qilindi, bajarilmoqda...`);
  await processOrder(ctx.api, order);
});

// ---------- Hisob ----------
async function showBalance(ctx) {
  const u = me(ctx);
  const kb = new InlineKeyboard().text("💳 Hisobni to'ldirish", "topup");
  await show(
    ctx,
    `💰 Balansingiz: <b>${fmt(u.balance)}</b>\n🆔 Telegram ID: <code>${u.id}</code>`,
    kb
  );
}

async function showOrders(ctx) {
  const list = data().orders.filter((o) => o.userId === ctx.from.id).slice(-10).reverse();
  if (!list.length) return show(ctx, "Sizda hali buyurtmalar yo'q.");
  const lines = list.map((o) =>
    [`#${o.id} ${esc(o.gameName)} — ${esc(o.pkgName)}`, `${fmt(o.price)} • ${statusLabel(o.status)}`, ...targetLines(o)].join("\n")
  );
  await show(ctx, "📦 <b>Oxirgi buyurtmalar:</b>\n\n" + lines.join("\n\n"));
}

// ---------- Hisobni to'ldirish (avtomatik: Click/Payme, yoki kartaga o'tkazib chek yuborish) ----------
// method — oldindan tanlangan usul (funksiyali tugmadan), bo'lmasa mijoz o'zi tanlaydi
async function startTopup(ctx, method) {
  if (method && !payments.methods().some((m) => m.id === method)) {
    return ctx.reply("😔 Bu to'lov usuli hozircha mavjud emas.");
  }
  if (!payments.methods().length) {
    return ctx.reply("😔 Hisobni to'ldirish usullari hozircha mavjud emas. Admin bilan bog'laning: " + data().settings.contact);
  }
  ctx.session.step = "u:topamount";
  ctx.session.tmp = method ? { method } : {};
  await ctx.reply(
    `💳 Qancha summaga to'ldirmoqchisiz?\nMinimal: ${fmt(data().settings.minTopup)}\n\nSummani raqam bilan yozing (masalan: 50000):`,
    { reply_markup: cancelKb() }
  );
}

// Valyuta yoqilgan bo'lsa usul tanlanadi; bo'lmasa to'g'ridan-to'g'ri so'mda to'ldirish
async function topupMenu(ctx) {
  const list = cur.usable();
  if (!list.length) return startTopup(ctx);
  ctx.session.step = null;
  ctx.session.tmp = {};
  const kb = new InlineKeyboard().text("💳 So'm (Click / Payme / karta)", "tp:card").row();
  list.forEach((c, i) => {
    kb.text(`${c.emoji} ${c.name}`, `tp:c:${c.code}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(CANCEL, "cancel");
  await ctx.reply("💰 Hisobni qanday to'ldirmoqchisiz?", { reply_markup: kb });
}

user.callbackQuery("topup", async (ctx) => {
  await ctx.answerCallbackQuery();
  await topupMenu(ctx);
});

user.callbackQuery("tp:card", async (ctx) => {
  await ctx.answerCallbackQuery();
  await startTopup(ctx);
});

// ---------- Valyutada to'ldirish ----------
const liveCur = async (ctx, code) => {
  const c = cur.find(code);
  if (!cur.ready(c)) {
    await ctx.answerCallbackQuery({ text: "Bu valyuta hozir mavjud emas", show_alert: true });
    return null;
  }
  return c;
};

user.callbackQuery(/^tp:c:([A-Z0-9]+)$/, async (ctx) => {
  const c = await liveCur(ctx, ctx.match[1]);
  if (!c) return;
  await ctx.answerCallbackQuery();
  ctx.session.step = null;
  ctx.session.tmp = {};
  const kb = new InlineKeyboard();
  (c.presets || [])
    .filter((n) => cur.toSom(c, n) >= data().settings.minTopup)
    .forEach((n) => kb.text(`${cur.fmtAmt(n)} ${c.code} ≈ ${fmt(cur.toSom(c, n))}`, `tp:a:${c.code}:${n}`).row());
  kb.text("✍️ Boshqa miqdor", `tp:m:${c.code}`).row().text(CANCEL, "cancel");
  await ctx.reply(
    `${c.emoji} <b>${esc(c.name)}</b>\n📈 Kurs: 1 ${esc(c.code)} = <b>${fmt(c.rate)}</b>\n\nMiqdorni tanlang:`,
    { parse_mode: "HTML", reply_markup: kb }
  );
});

user.callbackQuery(/^tp:m:([A-Z0-9]+)$/, async (ctx) => {
  const c = await liveCur(ctx, ctx.match[1]);
  if (!c) return;
  await ctx.answerCallbackQuery();
  ctx.session.step = "u:curamt";
  ctx.session.tmp = { curCode: c.code };
  const min = Math.ceil((data().settings.minTopup / c.rate) * 1e6) / 1e6;
  await ctx.reply(
    `✍️ Necha <b>${esc(c.code)}</b> yubormoqchisiz?\nMinimal: ${cur.fmtAmt(min)} ${esc(c.code)}\n\nMiqdorni yozing (masalan: <code>2.5</code>):`,
    { parse_mode: "HTML", reply_markup: cancelKb() }
  );
});

user.callbackQuery(/^tp:a:([A-Z0-9]+):(\d+(?:\.\d+)?)$/, async (ctx) => {
  const c = await liveCur(ctx, ctx.match[1]);
  if (!c) return;
  const n = Number(ctx.match[2]);
  if (!(c.presets || []).includes(n)) return ctx.answerCallbackQuery({ text: "Miqdor o'zgargan, qaytadan tanlang", show_alert: true });
  await ctx.answerCallbackQuery();
  await startCurPayment(ctx, c, n);
});

// Kursni shu so'rov uchun qayd qilib, to'lov ma'lumotlarini ko'rsatadi
async function startCurPayment(ctx, c, amount) {
  const st = data().settings;
  const som = cur.toSom(c, amount);
  if (som < st.minTopup || som > 50000000) {
    await ctx.reply(`❗️ Summa ${fmt(st.minTopup)} dan 50 000 000 so'm gacha bo'lishi kerak (hozir: ${fmt(som)}). Boshqa miqdor yuboring:`);
    return false;
  }
  ctx.session.step = "u:receipt";
  ctx.session.tmp = { curCode: c.code, curAmount: amount, rate: c.rate, amount: som };
  const net = esc(NETWORKS[c.network] || c.network);
  const lines = [
    `${c.emoji} <b>${esc(c.name)} orqali to'lov</b>`,
    "",
    `Yuboring: <b>${cur.fmtAmt(amount)} ${esc(c.code)}</b>`,
    `Hisobingizga: <b>${fmt(som)}</b> (kurs: 1 ${esc(c.code)} = ${fmt(c.rate)})`,
    "",
    `🔗 Tarmoq: <b>${net}</b>`,
    `👛 Hamyon: <code>${esc(c.address)}</code>`,
  ];
  if (c.memo) lines.push(`🏷 Memo: <code>${esc(c.memo)}</code> — <b>albatta yozing</b>`);
  lines.push(
    "",
    `⚠️ Faqat <b>${net}</b> tarmog'ida yuboring, aks holda mablag' yo'qoladi.`,
    "",
    "To'lovdan so'ng <b>tranzaksiya skrinshoti</b> yoki <b>hash</b> ini shu yerga yuboring."
  );
  await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: cancelKb() });
  return true;
}

async function createTopup(ctx, extra) {
  const tmp = ctx.session.tmp;
  const u = me(ctx);
  const t = { id: nextId("topup"), userId: u.id, amount: tmp.amount, status: "pending", createdAt: Date.now(), ...extra };
  if (tmp.curCode) Object.assign(t, { currency: tmp.curCode, curAmount: tmp.curAmount, rate: tmp.rate });
  data().topups.push(t);
  save();
  reset(ctx);

  await ctx.reply(`✅ To'lov yuborildi (#${t.id}). Admin tekshirib, hisobingizni to'ldiradi.`);
  const what = t.currency ? `${cur.fmtAmt(t.curAmount)} ${t.currency} (${fmt(t.amount)})` : fmt(t.amount);
  await notifyChat(ctx.api, `💳 Yangi to'lov #${t.id}: ${esc(u.name)} — ${esc(what)}`);
  const kb = new InlineKeyboard().text("✅ Tasdiqlash", `a:ta:${t.id}`).text("❌ Rad etish", `a:tr:${t.id}`);
  for (const id of allAdmins()) {
    try {
      await sendTopup(ctx.api, id, t, kb);
    } catch (e) {
      console.error("To'lov adminga yuborilmadi:", id, e.description || e.message);
    }
  }
}

async function startMethod(ctx, method) {
  const s = ctx.session;
  const st = data().settings;
  const n = s.tmp.amount;
  if (method === "card") {
    s.step = "u:receipt";
    s.tmp = { amount: n };
    return ctx.reply(
      `💳 <b>To'lov ma'lumotlari</b>\n\nKarta: <code>${esc(st.cardNumber)}</code>\nEgasi: ${esc(st.cardOwner)}\nSumma: <b>${fmt(n)}</b>\n\nTo'lovni amalga oshirib, <b>chek (skrinshot) rasmini</b> shu yerga yuboring.`,
      { parse_mode: "HTML", reply_markup: cancelKb() }
    );
  }
  if (method === "cardauto") {
    const cp = payments.createCardPayment(ctx.from.id, n);
    reset(ctx);
    if (!cp) return ctx.reply("😔 Hozir to'lovlar ko'p, 1–2 daqiqadan keyin qayta urinib ko'ring.");
    const until = new Date(cp.expiresAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tashkent" });
    return ctx.reply(
      `🏦 <b>Kartaga o'tkazish</b>\n\nKarta: <code>${esc(st.cardNumber)}</code>\nEgasi: ${esc(st.cardOwner)}\n\n💵 Aynan shu summani o'tkazing: <b>${fmt(cp.amount)}</b>\n(<code>${cp.amount}</code>)\n\n⏳ <b>${payments.pcfg().card.timeoutMin} daqiqa ichida</b> (${until} gacha) o'tkazing. Summa aynan bir xil bo'lishi shart — shunda hisobingiz avtomatik to'ldiriladi. Muddat o'tsa yoki summa boshqacha bo'lsa, pul avtomatik tushmaydi.`,
      { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("🔄 Holatni tekshirish", `pc:${cp.id}`) }
    );
  }
  const p = payments.createPayment(ctx.from.id, n, method);
  const url = payments.payUrl(p, ctx.me.username);
  reset(ctx);
  const label = method === "click" ? "Click" : "Payme";
  await ctx.reply(
    `💳 <b>${label} orqali to'lov</b>\nSumma: <b>${fmt(n)}</b>\n\nPastdagi tugmani bosib to'lang. To'lov o'tgach hisobingiz <b>avtomatik</b> to'ldiriladi va sizga xabar keladi.`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().url(`💳 ${label} orqali to'lash`, url).row().text("🔄 Holatni tekshirish", `pc:${p.id}`),
    }
  );
}

// Summa yozilgach: usulni tanlatadi (yoki bitta usul bo'lsa darhol o'tadi)
async function afterAmount(ctx) {
  const s = ctx.session;
  const ms = payments.methods();
  const pre = s.tmp.method && ms.find((m) => m.id === s.tmp.method);
  if (pre) return startMethod(ctx, pre.id);
  if (ms.length === 1) return startMethod(ctx, ms[0].id);
  if (!ms.length) { reset(ctx); return ctx.reply("😔 To'lov usullari hozircha mavjud emas."); }
  s.step = "u:pmethod";
  const kb = new InlineKeyboard();
  ms.forEach((m) => kb.text(m.label, `pm:${m.id}`).row());
  kb.text("❌ Bekor qilish", "cancel");
  await ctx.reply(`💵 Summa: <b>${fmt(s.tmp.amount)}</b>\n\nTo'lov usulini tanlang:`, { parse_mode: "HTML", reply_markup: kb });
}

user.callbackQuery(/^pm:(click|payme|card|cardauto)$/, async (ctx) => {
  const s = ctx.session;
  const method = ctx.match[1];
  if (s.step !== "u:pmethod" || !s.tmp.amount || !payments.methods().some((m) => m.id === method)) {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
  }
  await ctx.answerCallbackQuery();
  await startMethod(ctx, method);
});

user.callbackQuery(/^pc:(\d+)$/, async (ctx) => {
  const p = payments.findPayment(ctx.match[1]);
  if (!p || p.userId !== ctx.from.id) return ctx.answerCallbackQuery({ text: "To'lov topilmadi", show_alert: true });
  if (p.status === "paid") {
    return ctx.answerCallbackQuery({ text: `✅ To'langan. Balans: ${fmt(me(ctx).balance)}`, show_alert: true });
  }
  if (p.status === "expired") {
    return ctx.answerCallbackQuery({ text: "⌛️ Muddat tugagan. Hisobni qaytadan to'ldiring.", show_alert: true });
  }
  await ctx.answerCallbackQuery({ text: "⏳ To'lov hali kelmadi. To'lagan bo'lsangiz, bir daqiqa kuting.", show_alert: true });
});

// ---------- Do'st taklif qilish ----------
async function showReferral(ctx) {
  const u = me(ctx);
  const st = data().settings;
  const link = `https://t.me/${ctx.me.username}?start=ref_${u.id}`;
  const invited = Object.values(data().users).filter((x) => x.refBy === u.id);
  const paid = invited.filter((x) => x.refPaid).length;
  const bonusLine =
    st.refBonus > 0
      ? `\n🎁 Taklif qilgan do'stingiz birinchi marta hisobini to'ldirsa, sizga <b>${fmt(st.refBonus)}</b> bonus beriladi.`
      : "";
  await show(
    ctx,
    `👥 <b>Do'st taklif qilish</b>${bonusLine}\n\n🔗 Sizning havolangiz:\n<code>${link}</code>\n\nTaklif qilganlar: ${invited.length} ta (bonus olingan: ${paid} ta)`
  );
}

// ---------- API (mijozlar uchun) ----------
async function showApi(ctx) {
  const u = me(ctx);
  if (!apiSvc.enabled()) return ctx.reply("🔌 API hozircha mavjud emas.");
  const kb = new InlineKeyboard();
  let text;
  if (u.apiHash) {
    text = `🔌 <b>API ulangan</b>\nManzil: <code>${esc(apiSvc.baseUrl())}</code>\n\nKalit xavfsizlik uchun saqlanmaydi — yo'qotsangiz yangisini oling (eskisi ishlamay qoladi).`;
    kb.text("📖 Hujjat", "api:doc").row().text("🔄 Yangi kalit olish", "api:new");
  } else if (u.apiReq) {
    text = "⏳ API so'rovingiz admin tomonidan ko'rib chiqilmoqda.";
  } else {
    text = "🔌 <b>API</b>\nBotdagi buyurtmalarni o'z saytingiz yoki dasturingizdan avtomatik berish imkoniyati. Kerak bo'lsa so'rov yuboring — admin ko'rib chiqadi.";
    kb.text("📨 API so'rash", "api:req");
  }
  await show(ctx, text, kb);
}
user.callbackQuery("api:req", async (ctx) => {
  const u = me(ctx);
  if (!apiSvc.enabled()) return ctx.answerCallbackQuery({ text: "API hozircha mavjud emas", show_alert: true });
  if (u.apiHash || u.apiReq) return ctx.answerCallbackQuery({ text: "So'rov allaqachon yuborilgan yoki API ulangan", show_alert: true });
  u.apiReq = Date.now();
  save();
  await ctx.answerCallbackQuery({ text: "So'rov yuborildi" });
  await show(ctx, "⏳ API so'rovingiz adminga yuborildi. Javobni shu yerda olasiz.");
  const kb = new InlineKeyboard().text("✅ Berish", `a:akg:${u.id}`).text("❌ Rad etish", `a:akr:${u.id}`);
  await notifyAdmins(ctx.api, `🔌 <b>API so'rovi</b>\n👤 ${esc(u.name || "")} ${u.username ? "@" + esc(u.username) : ""} (<code>${u.id}</code>)\n💰 Balans: ${fmt(u.balance)}`, kb);
});
user.callbackQuery("api:new", async (ctx) => {
  const u = me(ctx);
  if (!u.apiHash || !apiSvc.enabled()) return ctx.answerCallbackQuery({ text: "API ulanmagan", show_alert: true });
  const key = apiSvc.issueKey(u);
  await ctx.answerCallbackQuery({ text: "Yangi kalit berildi" });
  await ctx.reply(`🔑 <b>Yangi API kalit</b> (eskisi o'chdi):\n<code>${key}</code>\n\n⚠️ Uni hech kimga bermang. Bu xabarni saqlab qo'ying — kalit boshqa ko'rsatilmaydi.`, { parse_mode: "HTML" });
});
user.callbackQuery("api:doc", async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.reply(apiSvc.docsText(), { parse_mode: "HTML" });
});

// ---------- Funksiyali tugmalar ----------
// content: shop | bal | orders | promo | ref | help | topup | game:<id>
async function runFunc(ctx, fn) {
  const st = data().settings;
  if (fn === "shop") return showGames(ctx);
  if (fn === "bal") return showBalance(ctx);
  if (fn === "orders") return showOrders(ctx);
  if (fn === "ref") return showReferral(ctx);
  if (fn === "help") return ctx.reply(`☎️ Aloqa: ${esc(st.contact)}`, { parse_mode: "HTML" });
  if (fn === "promo") {
    ctx.session.step = "u:promo";
    return ctx.reply("🎁 Promo kodni yuboring:", { reply_markup: cancelKb() });
  }
  if (fn === "topup") return topupMenu(ctx);
  if (fn === "pay_click") return startTopup(ctx, "click");
  if (fn === "pay_payme") return startTopup(ctx, "payme");
  if (fn === "pay_card") return startTopup(ctx, "card");
  if (fn === "pay_cardauto") return startTopup(ctx, "cardauto");
  const m = /^game:(\d+)$/.exec(fn || "");
  if (m) return showGame(ctx, m[1]);
  return ctx.reply("Bu tugma hozircha ishlamaydi.");
}

// ---------- Maxsus tugmalar va ichki menyular ----------
// Tugma turlari: text (matn), link (havola), func (bot funksiyasi), menu (ichida boshqa tugmalar bor ichki menyu)
const childrenOf = (id) => (data().settings.buttons || []).filter((b) => b.parent === id);

function subMenuKb(b) {
  const kb = new InlineKeyboard();
  childrenOf(b.id).forEach((c) => {
    if (c.type === "link") kb.url(("🔗 " + c.label).slice(0, 60), c.content).row();
    else kb.text((c.type === "menu" ? "📂 " : "") + c.label, `ub:${c.id}`).row();
  });
  if (b.parent) kb.text("⬅️ Orqaga", `ub:${b.parent}`);
  else kb.text("✖️ Yopish", "ub:x");
  return kb;
}

async function runButton(ctx, b) {
  if (b.type === "func") return runFunc(ctx, b.content);
  if (b.type === "menu") {
    const text = `📂 <b>${esc(b.label)}</b>` + (b.content ? "\n\n" + esc(b.content) : "") + (childrenOf(b.id).length ? "" : "\n\nBu bo'lim hozircha bo'sh.");
    return show(ctx, text, subMenuKb(b));
  }
  if (b.type === "link") {
    return ctx.reply("👇 " + b.label, {
      reply_markup: new InlineKeyboard().url(("🔗 " + b.label).slice(0, 60), b.content),
    });
  }
  return ctx.reply(b.content);
}

user.callbackQuery("ub:x", async (ctx) => {
  await ctx.answerCallbackQuery();
  try { await ctx.deleteMessage(); } catch (e) { /* o'chirib bo'lmadi */ }
});
user.callbackQuery(/^ub:(\d+)$/, async (ctx) => {
  const b = (data().settings.buttons || []).find((x) => x.id === Number(ctx.match[1]));
  if (!b) return ctx.answerCallbackQuery({ text: "Bu tugma topilmadi", show_alert: true });
  await ctx.answerCallbackQuery();
  reset(ctx);
  await runButton(ctx, b);
});

// ---------- Matnli xabarlar ----------
async function handleText(ctx) {
  const t = ctx.message.text.trim();
  const s = ctx.session;
  const st = data().settings;

  if (t === CANCEL) {
    reset(ctx);
    await ctx.reply("❌ Bekor qilindi.", { reply_markup: mainKb() });
    return true;
  }
  if (t === MENU.shop) { reset(ctx); await showGames(ctx); return true; }
  if (t === MENU.bal) { reset(ctx); await showBalance(ctx); return true; }
  if (t === MENU.orders) { reset(ctx); await showOrders(ctx); return true; }
  if (t === MENU.help) {
    reset(ctx);
    await ctx.reply(`☎️ Aloqa: ${esc(st.contact)}`, { parse_mode: "HTML" });
    return true;
  }

  if (t === MENU.promo) {
    reset(ctx);
    s.step = "u:promo";
    await ctx.reply("🎁 Promo kodni yuboring:", { reply_markup: cancelKb() });
    return true;
  }
  if (t === MENU.ref) { reset(ctx); await showReferral(ctx); return true; }
  if (t === MENU.api) { reset(ctx); await showApi(ctx); return true; }

  const custom = topButtons().find((b) => b.label === t);
  if (custom) {
    reset(ctx);
    await runButton(ctx, custom);
    return true;
  }

  switch (s.step) {
    case "u:id": {
      const { game } = lookup(s.tmp.pkgId);
      if (!game) { reset(ctx); await ctx.reply("Paket topilmadi."); return true; }
      if (kindOf(game) === "tg") {
        const uname = t.replace(/^https?:\/\/t\.me\//i, "").replace(/^@/, "");
        if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(uname)) {
          await ctx.reply("❗️ Username noto'g'ri. Masalan: @username (5–32 belgi, lotin harflari, raqam va _). Qayta yuboring:");
          return true;
        }
        s.tmp.playerId = "@" + uname;
        await verifyAccount(ctx);
        return true;
      }
      if (!validId(t, game.idFormat)) {
        await ctx.reply(
          game.idFormat === "any"
            ? "❗️ ID 3–40 belgi bo'lishi kerak (harf, raqam, # _ . -), bo'sh joysiz. Qayta yuboring:"
            : "❗️ ID faqat raqamlardan iborat bo'lishi kerak (4–20 ta raqam). Qayta yuboring:"
        );
        return true;
      }
      s.tmp.playerId = t;
      if (game.needsServer) {
        s.step = "u:server";
        await ctx.reply("🌐 Endi <b>Server (Zone) ID</b> ni yuboring (masalan: 2001):", {
          parse_mode: "HTML",
          reply_markup: cancelKb(),
        });
      } else {
        await verifyAccount(ctx);
      }
      return true;
    }
    case "u:account": {
      const { game } = lookup(s.tmp.pkgId);
      if (!game) { reset(ctx); await ctx.reply("Paket topilmadi."); return true; }
      if (!validAccount(t)) {
        await ctx.reply("❗️ 3–60 belgi bo'lishi kerak (harf, raqam, # _ . - @), bo'sh joysiz. Qayta yuboring:");
        return true;
      }
      s.tmp.playerId = t;
      if (game.needsServer) {
        s.step = "u:server";
        await ctx.reply("🌐 Endi <b>Server (Zone) ID</b> ni yuboring (masalan: 2001):", { parse_mode: "HTML", reply_markup: cancelKb() });
      } else {
        await verifyAccount(ctx);
      }
      return true;
    }
    case "u:email": {
      if (!validEmail(t)) {
        await ctx.reply("❗️ E-mail noto'g'ri (masalan: ism@gmail.com). Qayta yuboring:");
        return true;
      }
      s.tmp.email = t;
      s.tmp.playerId = t; // provayderga yuborish uchun
      const eg = lookup(s.tmp.pkgId).game;
      if (eg && provider.enabledFor(eg)) await verifyAccount(ctx);
      else await showConfirm(ctx);
      return true;
    }
    case "u:wallet": {
      const { game } = lookup(s.tmp.pkgId);
      if (!game) { reset(ctx); await ctx.reply("Paket topilmadi."); return true; }
      if (!validWallet(t, game.network)) {
        await ctx.reply("❗️ Hamyon manzili noto'g'ri yoki boshqa tarmoqniki. Nusxalab qayta yuboring:");
        return true;
      }
      s.tmp.wallet = t;
      if (game.network === "ton") {
        s.step = "u:memo";
        await ctx.reply("🏷 Memo (izoh) kerak bo'lsa yozing — birjaga yuborilsa, odatda shart. Kerak bo'lmasa <code>-</code> yuboring:", {
          parse_mode: "HTML",
          reply_markup: cancelKb(),
        });
      } else {
        await showConfirm(ctx);
      }
      return true;
    }
    case "u:memo": {
      s.tmp.memo = t === "-" ? "" : t.slice(0, 120);
      await showConfirm(ctx);
      return true;
    }
    case "u:friend":
      await ctx.reply("👇 Do'stingizni pastdagi «Do'stni tanlash» tugmasi orqali tanlang.");
      return true;
    case "u:buyamt": {
      const { game, pkg } = lookup(s.tmp.pkgId);
      const c = game && game.curCode ? cur.find(game.curCode) : null;
      if (!pkg || !pkg.custom || !game.active || !c || !(c.rate > 0)) {
        reset(ctx);
        await ctx.reply("Hozir qo'lda miqdor kiritib bo'lmaydi.");
        return true;
      }
      const n = cur.parseAmount(t);
      if (!Number.isFinite(n)) {
        await ctx.reply("❗️ Miqdorni raqam bilan yozing (masalan: 2.5). Qayta yuboring:");
        return true;
      }
      const price = cur.priceOf(game, pkg, n);
      if (price < 1000 || price > 50000000) {
        await ctx.reply(`❗️ Buyurtma ${fmt(1000)} dan 50 000 000 so'm gacha bo'lishi kerak (hozir: ${fmt(price)}). Boshqa miqdor yuboring:`);
        return true;
      }
      s.tmp = { pkgId: pkg.id, coins: n };
      s.step = "u:wallet";
      await ctx.reply(
        `${game.emoji} <b>${esc(game.name)}</b> — ${cur.fmtAmt(n)} ${esc(c.code)}\n💵 ${fmt(price)}\n\n👛 <b>${esc(NETWORKS[game.network] || "")}</b> tarmog'idagi hamyon manzilingizni yuboring:`,
        { parse_mode: "HTML", reply_markup: cancelKb() }
      );
      return true;
    }
    case "u:curamt": {
      const c = cur.find(s.tmp.curCode);
      if (!cur.ready(c)) { reset(ctx); await ctx.reply("Bu valyuta hozir mavjud emas."); return true; }
      const n = cur.parseAmount(t);
      if (!Number.isFinite(n)) {
        await ctx.reply("❗️ Miqdorni raqam bilan yozing (masalan: 2.5). Qayta yuboring:");
        return true;
      }
      await startCurPayment(ctx, c, n);
      return true;
    }
    case "u:server": {
      if (!/^\d{1,7}$/.test(t)) {
        await ctx.reply("❗️ Server ID faqat raqamlardan iborat bo'lishi kerak. Qayta yuboring:");
        return true;
      }
      s.tmp.serverId = t;
      await verifyAccount(ctx);
      return true;
    }
    case "u:topamount": {
      const n = parseInt(t.replace(/[\s,._]/g, ""), 10);
      if (!Number.isFinite(n) || n < st.minTopup || n > 50000000) {
        await ctx.reply(`❗️ Summa ${fmt(st.minTopup)} dan 50 000 000 gacha bo'lishi kerak. Qayta yuboring:`);
        return true;
      }
      s.tmp.amount = n;
      await afterAmount(ctx);
      return true;
    }
    case "u:pmethod": {
      await ctx.reply("👆 Yuqoridagi tugmalardan to'lov usulini tanlang.");
      return true;
    }
    case "u:promo": {
      const code = t.toUpperCase().replace(/\s+/g, "");
      const promo = data().promos.find((p) => p.code === code);
      const u = me(ctx);
      if (!promo || !promo.active) {
        await ctx.reply("❌ Bunday promo kod topilmadi yoki o'chirilgan. Qayta yuboring:");
        return true;
      }
      if (promo.maxUses > 0 && promo.usedBy.length >= promo.maxUses) {
        reset(ctx);
        await ctx.reply("😔 Bu promo kodning limiti tugagan.");
        return true;
      }
      if (promo.usedBy.includes(u.id)) {
        reset(ctx);
        await ctx.reply("ℹ️ Siz bu promo koddan allaqachon foydalangansiz.");
        return true;
      }
      promo.usedBy.push(u.id);
      u.balance += promo.amount;
      save();
      reset(ctx);
      await ctx.reply(`🎉 Promo kod qabul qilindi! Hisobingizga ${fmt(promo.amount)} qo'shildi.\n💰 Balans: ${fmt(u.balance)}`);
      return true;
    }
    case "u:receipt":
      if (s.tmp.curCode && /^[A-Za-z0-9_\-+/=:.]{8,200}$/.test(t)) {
        await createTopup(ctx, { txHash: t });
        return true;
      }
      await ctx.reply(
        s.tmp.curCode
          ? "📷 Tranzaksiya skrinshotini yoki hash (bo'sh joysiz) yuboring."
          : "📷 Iltimos, to'lov chekini rasm (skrinshot) ko'rinishida yuboring."
      );
      return true;
    default:
      return false;
  }
}

// ---------- Chek rasmi ----------
user.on("message:photo", async (ctx) => {
  if (ctx.session.step !== "u:receipt") return;
  const photo = ctx.message.photo[ctx.message.photo.length - 1];
  await createTopup(ctx, { fileId: photo.file_id });
});

module.exports = { user, handleText, mainKb, reset };
