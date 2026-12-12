// Kategoriya turlari, kiritilgan ma'lumotni tekshirish va buyurtmada ko'rsatish
const crypto = require("crypto");
const { esc } = require("./util");

const KINDS = {
  id: "🆔 Player ID",
  email: "📧 E-mail",
  wallet: "💎 Kripto hamyon",
  gift: "🎁 Telegram gift",
  account: "🔑 ID / e-mail / username",
  tg: "⭐ Telegram (username)",
};
const NETWORKS = { ton: "TON", trc20: "TRC20 (Tron)", evm: "ERC20 / BEP20", other: "Boshqa tarmoq" };

// Eski bazadagi o'yinlarda "kind" yo'q — ular Player ID turida
// Eski bazada "game" yoki bo'sh — Player ID turi; "tg" — Telegram Premium/Stars (username)
const kindOf = (x) => (!x || !x.kind || x.kind === "game" ? "id" : x.kind);

function validId(text, format) {
  if (format === "any") return /^[A-Za-z0-9#_.\-]{3,40}$/.test(text);
  return /^\d{4,20}$/.test(text);
}

const validEmail = (t) => t.length <= 100 && /^[^\s@<>]+@[^\s@<>]+\.[A-Za-z]{2,}$/.test(t);

// TON manzili: nazorat yig'indisi (CRC16) tekshiriladi, bitta harf xato bo'lsa ham o'tmaydi
function crc16(buf) {
  let crc = 0;
  for (const byte of buf) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc;
}
function validTon(a) {
  if (!/^[A-Za-z0-9_\-+/]{48}$/.test(a)) return false;
  const b = Buffer.from(a.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (b.length !== 36 || (b[0] !== 0x11 && b[0] !== 0x51)) return false; // testnet qabul qilinmaydi
  return crc16(b.subarray(0, 34)) === b.readUInt16BE(34);
}

// Tron manzili: Base58Check
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function validTron(a) {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
  let n = 0n;
  for (const c of a) n = n * 58n + BigInt(B58.indexOf(c));
  const hex = n.toString(16).padStart(50, "0");
  if (hex.length !== 50 || !hex.startsWith("41")) return false;
  const b = Buffer.from(hex, "hex");
  const sha = (x) => crypto.createHash("sha256").update(x).digest();
  return sha(sha(b.subarray(0, 21))).subarray(0, 4).equals(b.subarray(21));
}

function validWallet(a, network) {
  if (network === "ton") return validTon(a);
  if (network === "trc20") return validTron(a);
  if (network === "evm") return /^0x[0-9a-fA-F]{40}$/.test(a);
  return /^\S{20,100}$/.test(a);
}

// ID, e-mail yoki username — mijoz qaysi birini yozsa, shuni qabul qiladi
const validAccount = (t) => validEmail(t) || /^[A-Za-z0-9#_.\-@]{3,60}$/.test(t);

const maskEmail = (e) => {
  const [name, domain] = String(e).split("@");
  return `${name.slice(0, 2)}***@${domain}`;
};
const maskTail = (s) => (String(s).length > 10 ? `${String(s).slice(0, 4)}…${String(s).slice(-4)}` : String(s));

// Buyurtma kimga / qayerga ketishi. masked=true — guruh/kanal uchun yashirilgan ko'rinish
function targetLines(o, masked = false) {
  const kind = kindOf(o);
  const lines = [];
  if (kind === "email") {
    lines.push(`📧 E-mail: <code>${esc(masked ? maskEmail(o.email) : o.email)}</code>`);
  } else if (kind === "wallet") {
    lines.push(`🔗 Tarmoq: ${esc(NETWORKS[o.network] || o.network)}`);
    lines.push(`👛 Hamyon: <code>${esc(masked ? maskTail(o.wallet) : o.wallet)}</code>`);
    if (o.memo && !masked) lines.push(`🏷 Memo: <code>${esc(o.memo)}</code>`);
  } else if (kind === "gift") {
    const uname = o.recipientUsername && !masked ? ` @${esc(o.recipientUsername)}` : "";
    lines.push(`🎯 Qabul qiluvchi: <b>${esc(o.recipientName || "—")}</b>${uname}`);
    if (!masked) lines.push(`🆔 Telegram ID: <code>${esc(o.recipientId)}</code>`);
  } else if (kind === "tg") {
    if (o.playerId) lines.push(`👤 Username: <code>${esc(masked ? maskTail(o.playerId) : o.playerId)}</code>`);
  } else if (kind === "account") {
    const isMail = validEmail(o.playerId || "");
    const val = masked ? (isMail ? maskEmail(o.playerId) : maskTail(o.playerId)) : o.playerId;
    lines.push(`${isMail ? "📧 E-mail" : "🔑 ID / username"}: <code>${esc(val)}</code>`);
    if (o.serverId) lines.push(`🌐 Server: <code>${esc(o.serverId)}</code>`);
  } else {
    if (o.playerId) lines.push(`🆔 ID: <code>${esc(masked ? maskTail(o.playerId) : o.playerId)}</code>`);
    if (o.serverId) lines.push(`🌐 Server: <code>${esc(o.serverId)}</code>`);
  }
  if (o.nickname) {
    lines.push(`👤 Nik: <b>${esc(o.nickname)}</b> ${o.nickVerified ? "✅ tekshirilgan" : ""}`);
  }
  if (o.note && !masked) lines.push(`📝 Izoh: <code>${esc(o.note)}</code>`);
  return lines;
}

module.exports = { KINDS, NETWORKS, kindOf, validId, validEmail, validWallet, validAccount, targetLines };
