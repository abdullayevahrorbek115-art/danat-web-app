// Oddiy JSON-fayl ma'lumotlar bazasi (data/db.json).
// Kichik va o'rta botlar uchun yetarli. Katta oqim bo'lsa SQLite/PostgreSQL ga o'tkazing.
const fs = require("fs");
const path = require("path");

// Doimiy disk ulangan bo'lsa, DATA_DIR orqali uning yo'lini bering (masalan /data)
const FILE = path.join(process.env.DATA_DIR || path.join(__dirname, "data"), "db.json");

const defaults = () => ({
  settings: {
    cardNumber: "0000 0000 0000 0000",
    cardOwner: "Ism Familiya",
    contact: "@admin",
    welcome:
      "Xush kelibsiz! Bu yerda o'yinlar uchun tez va ishonchli donat qilishingiz mumkin.",
    minTopup: 5000,
    providerMode: "manual", // manual | api
    buttons: [], // maxsus menyu tugmalari { id, label, type: "text"|"link", content }
    provider: {}, // provayder sozlamalari (panel → Provayder)
    admins: [], // panel orqali qo'shilgan adminlar (Telegram ID)
    refBonus: 0, // taklif qilgan foydalanuvchiga bonus (so'm), 0 = o'chiq
    requiredChannels: [], // majburiy obuna kanallari (@username)
    currencies: [], // to'ldirish valyutalari (panel → Valyutalar)
    ordersChat: "", // buyurtma xabarlari boradigan guruh/kanal (ID yoki @username)
    apiEnabled: true, // mijozlar uchun HTTP API (panel → 🔌 API)
    pay: {}, // avtomatik to'lov tizimlari (panel → To'lov tizimlari): click, payme, card
  },
  games: [
    { id: 1, name: "PUBG Mobile", emoji: "🔫", needsServer: false, active: true, providerCode: "" },
    { id: 2, name: "Free Fire", emoji: "🔥", needsServer: false, active: true, providerCode: "" },
    { id: 3, name: "Mobile Legends", emoji: "⚔️", needsServer: true, active: true, providerCode: "" },
    { id: 4, name: "Standoff 2", emoji: "🎯", needsServer: false, active: true, providerCode: "" },
  ],
  packages: [], // { id, gameId, name, price, active, sku }
  users: {}, // { id, name, username, balance, joined }
  orders: [],
  topups: [],
  payments: [], // avto-to'lovlar { id, userId, amount, method, status }
  paymeTx: [], // Payme tranzaksiyalari
  promos: [], // { code, amount, maxUses, usedBy: [], active }
  seq: { game: 4, pkg: 0, order: 0, topup: 0, pay: 0, btn: 0 },
});

function load() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const d = defaults();
  if (fs.existsSync(FILE)) {
    const saved = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return {
      ...d,
      ...saved,
      settings: { ...d.settings, ...saved.settings },
      seq: { ...d.seq, ...saved.seq },
    };
  }
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2));
  return d;
}

// Yangi kategoriyalar bir marta qo'shiladi (eski baza ham saqlanib qoladi).
// O'chirilgan holda qo'shiladi: paket kiritib, o'zingiz yoqasiz.
function migrate(d) {
  let changed = false;
  if (!d.settings.seededV2) {
    const add = (g) => {
      d.seq.game += 1;
      d.games.push({ id: d.seq.game, needsServer: false, active: false, providerCode: "", ...g });
    };
    add({ name: "Telegram Gift", emoji: "🎁", kind: "gift" });
    add({ name: "TON", emoji: "💎", kind: "wallet", network: "ton" });
    add({ name: "USDT (TRC20)", emoji: "💵", kind: "wallet", network: "trc20" });
    d.settings.seededV2 = true;
    changed = true;
  }
  // To'ldirish valyutalari: kurs va hamyon kiritilmaguncha mijozga ko'rinmaydi
  if (!d.settings.seededV3) {
    const base = { emoji: "💱", memo: "", address: "", rate: 0, rateAt: 0, presets: [1, 5, 10], active: false };
    d.settings.currencies = [
      { ...base, code: "TON", name: "TON", emoji: "💎", network: "ton" },
      { ...base, code: "USDT", name: "USDT (TRC20)", emoji: "💵", network: "trc20", presets: [1, 5, 10, 50] },
    ];
    d.settings.seededV3 = true;
    changed = true;
  }
  // Kripto kategoriyalari valyutaga bog'lanadi: narx kursdan hisoblanadi
  if (!d.settings.seededV4) {
    const code = { ton: "TON", trc20: "USDT" };
    for (const c of d.settings.currencies) if (c.sellMarkup === undefined) c.sellMarkup = 0;
    for (const g of d.games) {
      const link = g.kind === "wallet" && !g.curCode && code[g.network];
      if (!link || !d.settings.currencies.some((c) => c.code === link)) continue;
      g.curCode = link;
      if (!d.packages.some((p) => p.gameId === g.id)) {
        for (const n of link === "TON" ? [1, 5, 10] : [5, 10, 50]) {
          d.seq.pkg += 1;
          d.packages.push({ id: d.seq.pkg, gameId: g.id, name: `${n} ${link}`, price: 0, active: true, sku: "", coins: n });
        }
      }
    }
    d.settings.seededV4 = true;
    changed = true;
  }
  if (changed) fs.writeFileSync(FILE, JSON.stringify(d, null, 2));
  return d;
}

let db = migrate(load());

const data = () => db;

function save() {
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

function nextId(key) {
  db.seq[key] = (db.seq[key] || 0) + 1;
  return db.seq[key];
}

function getUser(from) {
  let created = false;
  if (!db.users[from.id]) {
    db.users[from.id] = { id: from.id, balance: 0, joined: Date.now() };
    created = true;
  }
  const u = db.users[from.id];
  u.name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  u.username = from.username || "";
  if (created) save();
  return u;
}

module.exports = { data, save, nextId, getUser };
