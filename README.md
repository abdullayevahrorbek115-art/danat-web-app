# Donat bot (Telegram, Node.js + grammY)

PUBG Mobile, Free Fire, Mobile Legends va Standoff 2 uchun donat boti. Admin paneldan o'yin va paketlarni o'zingiz qo'shasiz, o'zgartirasiz, o'chirasiz.

## Ishga tushirish
1. **Token**: @BotFather → `/newbot`. Tokenni hech kimga ko'rsatmang.
2. `npm install`
3. `.env.example` ni `.env` deb nusxalang va `BOT_TOKEN` ni yozing.
4. Botga `/myid` yuboring, chiqqan raqamni `.env` dagi `ADMIN_IDS=` ga yozing.
5. `npm start` va botga `/admin` yuboring.

## Yangi: gift, TON/kripto, e-mail, nik
Panel → O'yinlar → kategoriya → **🧩 Turi**: Player ID, E-mail, Kripto hamyon yoki Telegram gift.
Telegram Gift, TON va USDT (TRC20) kategoriyalari tayyor, lekin o'chirilgan: paket qo'shib, "Yoqish" ni bosing.

- **Gift**: "Telegram giftlarni yuklash" → giftni tanlang → narx yozing. Bot o'zining Stars balansidan avtomatik yuboradi.
- **TON / USDT**: paket qo'shing (masalan `1 TON`). Admin o'z hamyonidan qo'lda yuboradi, "Nik / izoh" ga tranzaksiya hash yozib, "Bajarildi" bosadi. Kurs o'zgarsa narxni yangilang.
- **E-mail**: faqat e-mail so'raladi, parol so'ralmaydi.
- **ID formati**: "faqat raqam" yoki "harf+raqam" (# _ . -).
- **Nik**: provayder API bo'lsa avtomatik chiqadi; bo'lmasa mijoz yozadi yoki admin "Nik / izoh" orqali kiritadi.

> Diqqat: O'zbekistonda kripto sotish litsenziya talab qiladi.

## Hisobni valyutada to'ldirish (💱 Valyutalar)
Panel → 💱 Valyutalar. TON va USDT tayyor, lekin kurs va hamyon kiritilmaguncha mijozga ko'rinmaydi.
1. Valyutani tanlang → **Kursni yangilash** (1 birlik necha so'm), **Hamyon** (o'zingizning manzilingiz, tarmoqqa mosligi tekshiriladi), kerak bo'lsa **Memo**, **Tez miqdorlar** (masalan `1, 5, 10`), so'ng **Yoqish**.
2. Kurs o'zgarganda: **🔄 Kurslarni ketma-ket yangilash** — barcha valyutalarni birin-ketin so'raydi. 24 soatdan beri yangilanmagan kurs ⚠️ bilan ko'rinadi.
3. Mijoz: Hisobni to'ldirish → valyuta → tez tugma (`1 TON ≈ ... so'm`) yoki pastdagi **✍️ Boshqa miqdor** → hamyon va miqdor ko'rsatiladi → hash yoki skrinshot yuboradi.
4. Kurs mijoz so'ragan paytda qayd qilinadi. Admin xabarida miqdor, kurs, so'm summasi va hash ko'rinadi. **Hamyoningizga tushganini tekshirib**, "Tasdiqlash" ni bosasiz, balans qayd qilingan kursda to'ladi.
Valyuta yoqilmagan bo'lsa, faqat karta ishlaydi.

## Kripto sotish narxi kursdan (TON, USDT)
Kripto kategoriyasi (O'yinlar → TON → **💱 Narx kursi**) valyutaga bog'langan. Paketda faqat **miqdor** yoziladi (`1`, `5`, `10`), narx har safar hisoblanadi:
**narx = miqdor × kurs × (1 + ustama%)**.
- Kursni 💱 Valyutalar da bir marta o'zgartirasiz, hamma paket narxi va qo'lda kiritilgan miqdor narxi o'zi yangilanadi.
- **📊 Sotish ustamasi** — sizning foydangiz (masalan 3%). Ustamasiz kurs bilan sotsangiz, foyda bo'lmaydi.
- Mijoz paketlardan tashqari **✍️ Boshqa miqdor** ni bosib, istalgan miqdor yozadi (1 000 dan 50 000 000 so'mgacha).
- Tasdiqlash oynasidan keyin kurs o'zgarib qolsa, bot mijozga yangi narxni qayta ko'rsatadi, eski narxda yechmaydi.
- Kursi kiritilmagan kategoriya mijozga ko'rinmaydi. Eski, qo'lda narxli paketlar o'zgarmaydi; "🪙 Miqdori (kursdan)" bilan kursga o'tkazasiz.

## Mijoz uchun oqim
O'yin → paket → Player ID (Mobile Legends uchun Server ID ham) → ID tekshiruvi → tasdiqlash → balansdan to'lash → yetkazish.

Balans to'ldirish: mijoz summani yozadi, kartaga o'tkazadi, chek rasmini yuboradi, admin "Tasdiqlash" bosadi.

## Admin panel (/admin)
- 🎮 O'yinlar: qo'shish, nomini o'zgartirish, yoqish/o'chirish, Server ID talabi, o'chirish
- 📦 Paketlar: qo'shish (ketma-ket), nom, narx, yoqish/o'chirish, o'chirish
- 📦 Buyurtmalar: qo'lda yetkazish ("Bajarildi" / "Bekor qilish" — pul qaytadi)
- 💳 Chekslar: balans to'ldirishni tasdiqlash/rad etish
- 👥 Foydalanuvchilar: balansga qo'shish/ayirish
- ⚙️ Sozlamalar: karta, aloqa, salomlashish matni, minimal summa, yetkazish rejimi
- 📢 Barcha foydalanuvchilarga xabar, 📊 statistika

## ID tekshirish va avtomatik yetkazish
Bot o'zi o'yin serverlariga ulana olmaydi. Nikni ko'rsatish va donatni avtomatik yetkazish uchun **yetkazib beruvchi (supplier) xizmatining API si** kerak.

- Standart rejim `manual`: ID faqat raqam sifatida tekshiriladi, buyurtma adminga keladi, admin yetkazib "Bajarildi" bosadi.
- `api` rejimi uchun `provider.js` dagi `apiProvider` shablonini provayder hujjatiga moslang, `.env` ga `PROVIDER_URL` va `PROVIDER_KEY` yozing, panelda o'yinga "Provayder kodi", paketga "SKU" kiriting va Sozlamalarda rejimni `api` qiling.
- Kodi/SKU kiritilmagan o'yin yoki paket avtomatik `manual` bo'lib qoladi.
- Avtomatik yetkazish xato bersa, pul mijozga o'zi qaytariladi.

## Ma'lumotlar
Hammasi `data/db.json` da saqlanadi. Render bepul rejasida bu fayl har deploy/qayta ishga tushishda **o'chib ketadi** (doimiy disk yoki tashqi baza kerak). Uni vaqti-vaqti bilan zaxiralab turing.

## Serverga joylash
Doimiy ishlashi uchun VPS/Railway/Render da `pm2 start bot.js --name donat-bot` kabi ishga tushiring.

## Qo'shimcha imkoniyatlar
- 🎁 **Promo kodlar**: panel → Promo kodlar. Kod, summa va limit belgilanadi; foydalanuvchi menyudagi "Promo kod" tugmasi orqali kiritadi va hisobiga summa qo'shiladi (bir kishi bir marta).
- 👥 **Do'st taklif qilish**: har bir foydalanuvchining shaxsiy havolasi bor. Taklif qilingan do'st birinchi marta hisobini to'ldirganda (admin chekni tasdiqlaganda) taklif qilgan kishiga bonus beriladi. Bonus summasi: panel → Sozlamalar → "Do'st taklif bonusi" (0 = o'chiq).
- 📡 **Kanal/guruh**: panel → Kanal/guruh.
  - *Majburiy obuna*: kanal username'ini qo'shing (bot kanalda admin bo'lishi shart). A'zo bo'lmaganlar botdan foydalana olmaydi.
  - *Buyurtmalar guruhi/kanali*: yangi buyurtma, chek va bajarilgan buyurtma xabarlari shu yerga ham boradi. Guruh ID sini bilish uchun botni guruhga qo'shib, guruhda `/chatid` yozing.

## Adminlar
Panel → 👮 Adminlar. `.env` dagi `ADMIN_IDS` — bosh adminlar: ular boshqa admin qo'sha oladi va olib tashlay oladi. Qo'shilgan adminlar panelni to'liq ishlata oladi, lekin adminlarni boshqara olmaydi. Yangi adminning ID sini bilish uchun u botga `/myid` yozadi.

## Provayderni admin paneldan ulash (🔌 Provayder)
Kod yozish shart emas. Panel → 🔌 Provayder (faqat bosh adminlar):
1. **Manzil** va **API kalit** ni kiriting; kalit qaysi sarlavhada yuborilishini ko'rsating.
2. **ID tekshirish** va **Buyurtma** bo'limlarida so'rov yo'li, JSON shabloni va javobdagi maydon yo'llarini provayder hujjatiga moslang (standart qiymatlar bor).
3. **🧪 Sinash** tugmasi bilan haqiqiy ID ni tekshirib, provayderning xom javobini ko'ring va yo'llarni shunga qarab to'g'rilang.
4. Har bir o'yinga **provayder kodi**, paketga **SKU** kiriting, rejimni **API** ga o'tkazing va avval kichik buyurtma bilan sinang.

Cheklov: faqat oddiy JSON API lar (kalit sarlavhada yoki so'rovda) qo'llab-quvvatlanadi. Imzo (MD5/HMAC) talab qiladigan yoki natijani keyin webhook orqali yuboradigan provayderlar uchun qo'shimcha kod kerak.

Xavfsizlik: provayder javobi noaniq bo'lsa (tarmoq xatosi, vaqt tugashi, 5xx), pul qaytarilmaydi — buyurtma adminga qo'lda tekshirish uchun beriladi. Provayder aniq rad etsa, pul mijozga avtomatik qaytadi.

## Menyu tugmalari
Panel → 🔘 Tugmalar. Foydalanuvchi menyusiga o'zingizning tugmalaringizni qo'shasiz (12 tagacha):
- 📝 **Matnli**: bosilganda botdan matn chiqadi (qoidalar, narxlar, aloqa...).
- 🔗 **Havolali**: bosilganda havola tugmasi chiqadi (kanal, sayt...).
Yangi tugma foydalanuvchida /start bosganda yoki «📢 Xabar yuborish» dan keyin paydo bo'ladi (xabar yuborganda menyu ham yangilanadi).
