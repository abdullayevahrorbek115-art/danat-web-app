// Shaxsiy Telegram akkauntni ulash uchun BIR MARTA ishlatiladi (o'z kompyuteringizda):
//   1) https://my.telegram.org -> API development tools -> api_id va api_hash oling
//   2) npm install
//   3) TG_API_ID=123456 TG_API_HASH=abcdef... node login.js
//   4) Telefon, Telegramga kelgan kod (va bo'lsa 2 bosqichli parol) ni kiriting
//   5) Chiqqan uzun matn = TG_SESSION. Uni FAQAT Render > Environment ga qo'ying.
// DIQQAT: kodni ham, TG_SESSION ni ham hech kimga va Telegram chatiga yubormang!
const readline = require("readline");
const { TelegramClient } = require("telegram");
const { StringSession } = require("telegram/sessions");

const apiId = Number(process.env.TG_API_ID);
const apiHash = process.env.TG_API_HASH;
if (!apiId || !apiHash) {
  console.error("TG_API_ID va TG_API_HASH ni kiriting. Masalan: TG_API_ID=123 TG_API_HASH=abc node login.js");
  process.exit(1);
}
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));

(async () => {
  const client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 5 });
  await client.start({
    phoneNumber: () => ask("Telefon raqam (+998...): "),
    phoneCode: () => ask("Telegramdan kelgan kod: "),
    password: () => ask("2 bosqichli parol (bo'lmasa Enter): "),
    onError: (e) => console.error("Xato:", e.message || e),
  });
  const me = await client.getMe();
  console.log("\n✅ Ulandi:", me.firstName, me.username ? "@" + me.username : "");
  console.log("\nTG_SESSION (maxfiy! faqat Render Environment ga qo'ying):\n");
  console.log(client.session.save());
  console.log();
  rl.close();
  await client.disconnect();
  process.exit(0);
})();
