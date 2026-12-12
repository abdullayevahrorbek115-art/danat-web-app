// Telegram gift yuborish.
//  • "bot"     — botning o'z Stars balansidan (Bot API sendGift). Sozlash shart emas.
//  • "account" — sizning shaxsiy Telegram akkauntingizdan (MTProto, GramJS). Gift sizning Stars balansingizdan ketadi.
// Akkaunt .env orqali ulanadi: TG_API_ID, TG_API_HASH, TG_SESSION (login.js bilan olinadi).
// Sessiya matni akkauntingizga to'liq kirish beradi: uni FAQAT .env/Render Environment da saqlang,
// GitHub'ga yoki db.json ga yozmang.
const { data } = require("./db");

const mode = () => (data().settings.giftSender === "account" ? "account" : "bot");
const configured = () => !!(process.env.TG_API_ID && process.env.TG_API_HASH && process.env.TG_SESSION);
// Akkauntdan yuborishda qabul qiluvchi username orqali topiladi (akkaunt u bilan tanish bo'lmasa ID bo'yicha topib bo'lmaydi)
const needsUsername = () => mode() === "account";
const ready = () => mode() === "bot" || configured();

// Yuborishdan oldin yoki aniq rad etilgan xatolar: gift yuborilmagan, pul qaytariladi
class Rejected extends Error {}

// SendStarsForm da Telegram aniq rad etgan xatolar (gift ketmagan). Boshqa xatolar (tarmoq, FLOOD_WAIT...) noaniq.
const DEFINITE = new Set([
  "BALANCE_TOO_LOW", "STARGIFT_USAGE_LIMITED", "STARGIFT_INVALID", "STARGIFT_NOT_FOUND", "STARGIFT_SOLD_OUT",
  "PEER_ID_INVALID", "USER_ID_INVALID", "USERNAME_NOT_OCCUPIED", "USERNAME_INVALID", "USER_PRIVACY_RESTRICTED",
  "INPUT_USER_DEACTIVATED", "USER_DELETED", "FORM_EXPIRED", "FORM_ID_EXPIRED", "FORM_UNSUPPORTED", "PAYMENT_UNSUPPORTED",
]);

const errText = (e) => (e && (e.errorMessage || e.description || e.message)) || String(e);

// ---------- Bot (Stars balansi) ----------
async function sendFromBot(api, order) {
  try {
    await api.raw.sendGift({ user_id: order.recipientId, gift_id: order.giftId });
    return { ok: true, ref: "bot-gift" };
  } catch (e) {
    // Telegram aniq rad etdi -> pul qaytadi. Tarmoq xatosi / 5xx -> natija noaniq (chaqiruvchi ushlaydi)
    if (e.error_code && e.error_code < 500) return { ok: false, error: e.description || e.message };
    throw e;
  }
}

// ---------- Shaxsiy akkaunt (MTProto) ----------
let clientP = null;
function client() {
  if (!configured()) return Promise.reject(new Rejected("Gift akkaunti ulanmagan (TG_SESSION yo'q)"));
  if (!clientP) {
    clientP = (async () => {
      const { TelegramClient } = require("telegram"); // faqat kerak bo'lganda yuklanadi
      const { StringSession } = require("telegram/sessions");
      const c = new TelegramClient(new StringSession(process.env.TG_SESSION), Number(process.env.TG_API_ID), process.env.TG_API_HASH, {
        connectionRetries: 5,
      });
      await c.connect();
      if (!(await c.checkAuthorization())) throw new Rejected("Akkaunt sessiyasi yaroqsiz. login.js ni qayta ishga tushiring");
      return c;
    })().catch((e) => {
      clientP = null; // keyingi urinishda qaytadan ulanadi
      throw e;
    });
  }
  return clientP;
}

const toLong = (v) => {
  try { return require("big-integer")(String(v)); } catch (e) { return String(v); }
};

async function sendFromAccount(order) {
  const { Api } = require("telegram");
  // 1-bosqich: pul hali yechilmagan. Bu yerdagi har qanday xato = gift ketmagan -> pul qaytadi.
  let c, invoice, form;
  try {
    if (!order.recipientUsername) throw new Rejected("Qabul qiluvchida username yo'q");
    c = await client();
    const peer = await c.getInputEntity("@" + order.recipientUsername);
    invoice = new Api.InputInvoiceStarGift({ peer, giftId: toLong(order.giftId), hideName: false });
    form = await c.invoke(new Api.payments.GetPaymentForm({ invoice }));
    // Himoya: Telegram so'ragan Stars miqdori biz kutganidan farq qilsa, yubormaymiz
    const total = ((form.invoice && form.invoice.prices) || []).reduce((a, p) => a + Number(p.amount), 0);
    if (order.giftStars && total && total !== Number(order.giftStars)) {
      throw new Rejected(`Gift narxi o'zgargan (${total} ⭐, kutilgan ${order.giftStars} ⭐)`);
    }
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
  // 2-bosqich: Stars yechiladi. Aniq rad etilmasa — natija noaniq (istisno tashlanadi).
  try {
    await c.invoke(new Api.payments.SendStarsForm({ formId: form.formId, invoice }));
    return { ok: true, ref: "account-gift" };
  } catch (e) {
    if (DEFINITE.has(e && e.errorMessage)) return { ok: false, error: errText(e) };
    throw e;
  }
}

// -> { ok:true, ref } | { ok:false, error } ; noaniq holatda istisno tashlaydi
async function send(api, order) {
  return mode() === "account" ? sendFromAccount(order) : sendFromBot(api, order);
}

// Panel uchun: akkaunt ma'lumoti va Stars balansi
async function accountInfo() {
  const c = await client();
  const { Api } = require("telegram");
  const me = await c.getMe();
  let stars = null;
  try {
    const st = await c.invoke(new Api.payments.GetStarsStatus({ peer: new Api.InputPeerSelf() }));
    const b = st.balance;
    stars = b && b.amount !== undefined ? Number(b.amount) : Number(b);
  } catch (e) { /* balans ixtiyoriy */ }
  return {
    name: [me.firstName, me.lastName].filter(Boolean).join(" "),
    username: me.username || "",
    phone: me.phone ? String(me.phone).replace(/.(?=.{3})/g, "•") : "",
    stars,
  };
}

const reset = () => { clientP = null; };
module.exports = { reset, mode, configured, needsUsername, ready, send, accountInfo, sendFromBot };
