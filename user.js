// Foydalanuvchi qismi: o'yin tanlash -> paket -> ID kiritish -> tekshirish -> to'lov -> yetkazish
const { Composer, Keyboard, InlineKeyboard } = require("grammy");
const { data, save, nextId } = require("./db");
const { esc, fmt, show, MENU } = require("./util");
const provider = require("./provider");
const { processOrder, notifyAdmins, notifyChat, statusLabel, sendTopup } = require("./orders");
const cur = require("./currency");
const { allAdmins } = require("./config");
const { NETWORKS, kindOf, validId, validEmail, validWallet, validAccount, targetLines } = require("./targets");

const CANCEL = "❌ Bekor qilish";

const user = new Composer();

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
  // Admin paneldan qo'shilgan maxsus tugmalar (qatorda 2 tadan)
  (data().settings.buttons || []).forEach((b, i) => {
    if (i % 2 === 0) kb.row();
    kb.text(b.label);
  });
  return kb.resized();
};

const reset = (ctx) => {
  ctx.session.step = null;
  ctx.session.tmp = {};
};
const cancelKb = () => new InlineKeyboard().text("❌ Bekor qilish", "cancel");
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

user.callbackQuery(/^g:(\d+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const game = data().games.find((g) => g.id === Number(ctx.match[1]));
  if (!game || !game.active) return show(ctx, "O'yin topilmadi.");
  const list = data().packages.filter(
    (p) => p.gameId === game.id && p.active && !p.custom && (kindOf(game) !== "gift" || p.giftId) && cur.priceOf(game, p) > 0
  );
  const kb = new InlineKeyboard();
  list.forEach((p) => kb.text(`${p.name} — ${fmt(cur.priceOf(game, p))}`, `p:${p.id}`).row());
  // Kripto: qo'lda miqdor kiritish (narx kursdan hisoblanadi)
  const sc = kindOf(game) === "wallet" && game.curCode ? cur.find(game.curCode) : null;
  if (sc && sc.rate > 0) kb.text("✍️ Boshqa miqdor", `gx:${game.id}`).row();
  kb.text("⬅️ Orqaga", "games");
  const head = `${game.emoji} <b>${esc(game.name)}</b>\n`;
  await show(ctx, head + (list.length ? "Paketni tanlang:" : "Hozircha paketlar yo'q."), kb);
});

user.callbackQuery(/^p:(\d+)$/, async (ctx) => {
  const { pkg, game } = lookup(ctx.match[1]);
  if (!pkg || !game || !pkg.active || !game.active || (kindOf(game) === "gift" && !pkg.giftId)) {
    return ctx.answerCallbackQuery({ text: "Bu paket hozir mavjud emas", show_alert: true });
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
  return ctx.reply(head + "🆔 O'yindagi <b>Player ID</b> ingizni yuboring:", html);
});

// ---------- Telegram gift: qabul qiluvchi ----------
const fullName = (x) => [x.first_name, x.last_name].filter(Boolean).join(" ");

user.callbackQuery("gift:self", async (ctx) => {
  if (ctx.session.step !== "u:giftwho") {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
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
    reset(ctx);
    await ctx.reply("⚠️ ID tekshirish xizmati vaqtincha ishlamayapti. Birozdan keyin urinib ko'ring.");
    return;
  }
  if (!r.ok) {
    s.step = { account: "u:account", email: "u:email" }[kindOf(game)] || "u:id";
    delete s.tmp.playerId;
    delete s.tmp.serverId;
    delete s.tmp.email;
    await ctx.reply("❌ Bunday akkaunt topilmadi. To'g'ri ma'lumot yuboring:", { reply_markup: cancelKb() });
    return;
  }
  if (r.nickname) {
    s.tmp.nickname = String(r.nickname);
    s.tmp.nickVerified = true;
    return showConfirm(ctx);
  }
  // Provayder nikni bermasa, mijozdan so'raymiz
  s.step = "u:nick";
  await ctx.reply("👤 O'yindagi <b>nikingizni</b> yozing:", {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard().text("⏭ O'tkazib yuborish", "nick:skip").text(CANCEL, "cancel"),
  });
}

user.callbackQuery("nick:skip", async (ctx) => {
  if (ctx.session.step !== "u:nick") {
    return ctx.answerCallbackQuery({ text: "Sessiya eskirdi, qaytadan boshlang.", show_alert: true });
  }
  await ctx.answerCallbackQuery();
  await showConfirm(ctx);
});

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
  const lines = [
    `${game.emoji} <b>${esc(game.name)}</b> — ${esc(pkgName(game, pkg, s.tmp))}`,
    `💵 Narxi: <b>${fmt(price)}</b>`,
    ...targetLines({ ...s.tmp, kind, network: game.network }),
    "",
    s.tmp.nickVerified
      ? "✅ Akkaunt topildi. Tasdiqlaysizmi?"
      : "⚠️ Ma'lumotlarni yaxshilab tekshiring — xato manzilga yuborilgan buyurtma qaytarilmaydi.",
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
  const kind = kindOf(game);
  const filled = { id: s.tmp.playerId, account: s.tmp.playerId, email: s.tmp.email, wallet: s.tmp.wallet, gift: s.tmp.recipientId && pkg.giftId };
  if (!filled[kind]) {
    reset(ctx);
    return ctx.answerCallbackQuery({ text: "Paket o'zgargan, qaytadan boshlang.", show_alert: true });
  }
  const price = cur.priceOf(game, pkg, s.tmp.coins);
  const pname = pkgName(game, pkg, s.tmp);
  if (!(price > 0)) {
    reset(ctx);
    return ctx.answerCallbackQuery({ text: "Narx hisoblanmadi, qaytadan boshlang.", show_alert: true });
  }
  if (s.tmp.price !== undefined && price !== s.tmp.price) {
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
    price: price,
    kind: kindOf(game),
    playerId: tmp.playerId || "",
    serverId: tmp.serverId || "",
    nickname: tmp.nickname || "",
    nickVerified: !!tmp.nickVerified,
    email: tmp.email || "",
    wallet: tmp.wallet || "",
    memo: tmp.memo || "",
    network: game.network || "",
    giftId: pkg.giftId || "",
    recipientId: tmp.recipientId || 0,
    recipientName: tmp.recipientName || "",
    recipientUsername: tmp.recipientUsername || "",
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
  const list = data().orders.filter((o) => o.userId === ctx.from.id).slice(-7).reverse();
  if (!list.length) return show(ctx, "Sizda hali buyurtmalar yo'q.");
  const lines = list.map(
    (o) => [`#${o.id} ${esc(o.gameName)} — ${esc(o.pkgName)}`, `${fmt(o.price)} • ${statusLabel(o.status)}`, ...targetLines(o)].join("\n")
  );
  await show(ctx, "📦 <b>Oxirgi buyurtmalar:</b>\n\n" + lines.join("\n\n"));
}

async function askCardAmount(ctx) {
  ctx.session.step = "u:topamount";
  ctx.session.tmp = {};
  await ctx.reply(
    `💳 Qancha summaga to'ldirmoqchisiz?\nMinimal: ${fmt(data().settings.minTopup)}\n\nSummani raqam bilan yozing (masalan: 50000):`,
    { reply_markup: cancelKb() }
  );
}

user.callbackQuery("topup", async (ctx) => {
  await ctx.answerCallbackQuery();
  const list = cur.usable();
  if (!list.length) return askCardAmount(ctx); // valyuta sozlanmagan — faqat karta
  ctx.session.step = null;
  ctx.session.tmp = {};
  const kb = new InlineKeyboard().text("💳 Karta (so'm)", "tp:card").row();
  list.forEach((c, i) => {
    kb.text(`${c.emoji} ${c.name}`, `tp:c:${c.code}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text(CANCEL, "cancel");
  await ctx.reply("💰 Hisobni qanday to'ldirmoqchisiz?", { reply_markup: kb });
});

user.callbackQuery("tp:card", async (ctx) => {
  await ctx.answerCallbackQuery();
  await askCardAmount(ctx);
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
  const lines = [
    `${c.emoji} <b>${esc(c.name)} orqali to'lov</b>`,
    "",
    `Yuboring: <b>${cur.fmtAmt(amount)} ${esc(c.code)}</b>`,
    `Hisobingizga: <b>${fmt(som)}</b> (kurs: 1 ${esc(c.code)} = ${fmt(c.rate)})`,
    "",
    `🔗 Tarmoq: <b>${esc(NETWORKS[c.network] || c.network)}</b>`,
    `👛 Hamyon: <code>${esc(c.address)}</code>`,
  ];
  if (c.memo) lines.push(`🏷 Memo: <code>${esc(c.memo)}</code> — <b>albatta yozing</b>`);
  lines.push(
    "",
    `⚠️ Faqat <b>${esc(NETWORKS[c.network] || c.network)}</b> tarmog'ida yuboring, aks holda mablag' yo'qoladi.`,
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

  const custom = (st.buttons || []).find((b) => b.label === t);
  if (custom) {
    reset(ctx);
    if (custom.type === "link") {
      await ctx.reply("👇 " + custom.label, {
        reply_markup: new InlineKeyboard().url(("🔗 " + custom.label).slice(0, 60), custom.content),
      });
    } else {
      await ctx.reply(custom.content);
    }
    return true;
  }

  switch (s.step) {
    case "u:id": {
      const { game } = lookup(s.tmp.pkgId);
      if (!game) { reset(ctx); await ctx.reply("Paket topilmadi."); return true; }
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
    case "u:server": {
      if (!/^\d{1,7}$/.test(t)) {
        await ctx.reply("❗️ Server ID faqat raqamlardan iborat bo'lishi kerak. Qayta yuboring:");
        return true;
      }
      s.tmp.serverId = t;
      await verifyAccount(ctx);
      return true;
    }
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
    case "u:nick": {
      s.tmp.nickname = t.slice(0, 40);
      await showConfirm(ctx);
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
        await verifyAccount(ctx); // provayder nikni bersa o'zi chiqadi, bermasa mijozdan so'raydi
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
    case "u:topamount": {
      const n = parseInt(t.replace(/[\s,._]/g, ""), 10);
      if (!Number.isFinite(n) || n < st.minTopup || n > 50000000) {
        await ctx.reply(`❗️ Summa ${fmt(st.minTopup)} dan 50 000 000 gacha bo'lishi kerak. Qayta yuboring:`);
        return true;
      }
      s.tmp.amount = n;
      s.step = "u:receipt";
      await ctx.reply(
        `💳 <b>To'lov ma'lumotlari</b>\n\nKarta: <code>${esc(st.cardNumber)}</code>\nEgasi: ${esc(st.cardOwner)}\nSumma: <b>${fmt(n)}</b>\n\nTo'lovni amalga oshirib, <b>chek (skrinshot) rasmini</b> shu yerga yuboring.`,
        { parse_mode: "HTML", reply_markup: cancelKb() }
      );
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
