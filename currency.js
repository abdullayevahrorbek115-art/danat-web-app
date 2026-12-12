// To'ldirish valyutalari: kurs (1 birlik = necha so'm) admin paneldan qo'lda yangilanadi
const { data } = require("./db");
const { kindOf } = require("./targets");

const list = () => data().settings.currencies || [];
const find = (code) => list().find((c) => c.code === code);
// Mijozga ko'rinishi uchun: yoqilgan, kursi va hamyoni kiritilgan
const ready = (c) => !!c && c.active && c.rate > 0 && !!c.address;
const usable = () => list().filter(ready);
const toSom = (c, amount) => Math.round(amount * c.rate);
const fmtAmt = (n) => String(Number(Number(n).toFixed(6)));

// Kripto miqdori: 1, 0.5, 2,5 (6 xonagacha kasr)
function parseAmount(t) {
  const x = String(t).trim().replace(/\s/g, "");
  if (!/^\d+([.,]\d{1,6})?$/.test(x)) return NaN;
  const n = parseFloat(x.replace(",", "."));
  return n > 0 ? n : NaN;
}

// Kurs (so'm): "25000", "25 000", "12,650" (minglik vergul), "12,5" (kasr)
function parseRate(t) {
  let x = String(t).trim().replace(/[\s_]/g, "");
  x = /^\d+,\d{1,2}$/.test(x) ? x.replace(",", ".") : x.replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(x)) return NaN;
  const n = parseFloat(x);
  return n > 0 && n < 1e9 ? n : NaN;
}

const STALE_MS = 24 * 3600 * 1000;
const isStale = (c) => c.rate > 0 && Date.now() - (c.rateAt || 0) > STALE_MS;
function ageText(ts) {
  if (!ts) return "hech qachon";
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "hozirgina";
  if (m < 60) return `${m} daqiqa oldin`;
  if (m < 48 * 60) return `${Math.round(m / 60)} soat oldin`;
  return `${Math.round(m / 1440)} kun oldin`;
}

// Ustama (%): 0, 3, 2.5
function parsePct(t) {
  const x = String(t).trim().replace("%", "").replace(",", ".");
  if (!/^\d+(\.\d)?$/.test(x)) return NaN;
  const n = parseFloat(x);
  return n <= 100 ? n : NaN;
}

// Sotish narxi (so'm). Kripto kategoriyasi valyutaga bog'langan va paketda miqdor (coins) bo'lsa —
// narx joriy kursdan: miqdor × kurs × (1 + ustama%). Aks holda paketning qo'lda yozilgan narxi.
function priceOf(game, pkg, coins) {
  const c = game && kindOf(game) === "wallet" && game.curCode ? find(game.curCode) : null;
  const n = pkg.custom ? coins : pkg.coins;
  if (c && c.rate > 0 && n > 0) return Math.round(n * c.rate * (1 + (c.sellMarkup || 0) / 100));
  return pkg.custom ? 0 : pkg.price;
}

module.exports = { priceOf, parsePct, list, find, ready, usable, toSom, fmtAmt, parseAmount, parseRate, isStale, ageText };
