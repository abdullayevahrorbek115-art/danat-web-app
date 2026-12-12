// Gift akkauntini sayt orqali ulash: telefon -> kod -> (parol) -> TG_SESSION.
// Admin paneldan 15 daqiqalik bir martalik havola olinadi. Kod Telegram chatiga yozilmaydi (shuning uchun bekor bo'lmaydi).
const crypto = require("crypto");

const TTL = 15 * 60 * 1000;
let cur = null; // { token, exp, client, phone, hash, step, tries }

const configured = () => !!(process.env.TG_API_ID && process.env.TG_API_HASH);
const baseUrl = () => (process.env.PUBLIC_URL || "").replace(/\/$/, "");

function createLink() {
  if (cur && cur.client) { try { cur.client.disconnect(); } catch (e) {} }
  cur = { token: crypto.randomBytes(24).toString("hex"), exp: Date.now() + TTL, step: "phone", tries: 0 };
  return baseUrl() + "/gl/" + cur.token;
}
const valid = (t) => cur && cur.token === t && Date.now() < cur.exp;
function finish() {
  if (cur && cur.client) { try { cur.client.disconnect(); } catch (e) {} }
  cur = null;
}

const PAGE = `<!doctype html><html lang="uz"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Akkauntni ulash</title>
<style>body{font-family:system-ui,sans-serif;max-width:440px;margin:24px auto;padding:0 16px;background:#f4f6f8;color:#111}
.c{background:#fff;border-radius:14px;padding:20px;box-shadow:0 2px 10px #0001}h2{margin-top:0}
input,button{width:100%;font-size:18px;padding:12px;margin-top:10px;border-radius:10px;border:1px solid #bbb;box-sizing:border-box}
button{background:#2481cc;color:#fff;border:0}#m{margin-top:12px;color:#b00020;white-space:pre-wrap}textarea{width:100%;height:150px;font-size:13px;margin-top:10px}
.w{background:#fff3cd;padding:10px;border-radius:8px;font-size:14px;margin-top:12px}</style></head><body><div class="c">
<h2>🎁 Gift akkauntini ulash</h2><div id="a"></div><div id="m"></div></div>
<script>
const base=location.pathname;
const A=document.getElementById("a"),M=document.getElementById("m");
let poll=null;
async function state(){try{const r=await fetch(base+"/state",{cache:"no-store"});return await r.json();}catch(e){return null;}}
async function post(p,b){M.style.color="#555";M.textContent="Yuborilmoqda... biroz kuting";
 let timer=setInterval(async()=>{const st=await state();if(st===null){M.style.color="#b00020";M.textContent="Server bilan aloqa uzildi (Render qayta ishga tushgan bo'lishi mumkin). Sahifani yangilang yoki paneldan yangi havola oling.";}else if(st.ok===false||st.error){M.style.color="#b00020";M.textContent=st.error||"Xato";}},4000);
 try{const r=await fetch(base+p,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});const t=await r.text();clearInterval(timer);M.textContent="";
  try{return JSON.parse(t);}catch(e){return{ok:false,error:"Server noto'g'ri javob berdi ("+r.status+"): "+t.slice(0,100)};}}
 catch(e){clearInterval(timer);return{ok:false,error:"Aloqa xatosi: "+e.message+". Sahifani yangilang — kod yuborilgan bo'lsa, kod maydoni chiqadi."};}}
function form(label,ph,btn,fn,type){A.innerHTML='<div>'+label+'</div><input id="i" '+(type?'type="'+type+'"':'')+' placeholder="'+ph+'" autocomplete="off"><button id="b">'+btn+'</button>';
document.getElementById("b").onclick=async()=>{const v=document.getElementById("i").value.trim();if(!v)return;document.getElementById("b").disabled=true;const r=await fn(v);if(!r.ok){M.style.color="#b00020";M.textContent=r.error||"Xato";document.getElementById("b").disabled=false;}else next(r);};}
function next(r){
 if(r.step==="code")form("Telegram ilovangizga (yoki SMS) kelgan kodni yozing:","12345","Tasdiqlash",v=>post("/code",{code:v}));
 else if(r.step==="password")form("2 bosqichli parolingizni yozing:","Parol","Kirish",v=>post("/password",{password:v}),"password");
 else if(r.step==="done"){A.innerHTML='<div>✅ Ulandi: <b>'+r.name+'</b></div><div class="w">Quyidagi matn — <b>TG_SESSION</b>. Uni Render → Environment → <b>TG_SESSION</b> ga qo\\'ying va Save, rebuild and deploy bosing. Hech kimga bermang, bu akkauntingizga to\\'liq kirish!</div><textarea id="t" readonly>'+r.session+'</textarea><button onclick="navigator.clipboard.writeText(document.getElementById(\\'t\\').value).then(()=>this.textContent=\\'Nusxalandi ✅\\')">Nusxalash</button>';}
}
function start(){form("Telegram telefon raqamingiz (+998...):","+998901234567","Kod yuborish",v=>post("/phone",{phone:v}),"tel");}
fetch(base+"/state").then(r=>r.json()).then(r=>{if(r.step==="code"||r.step==="password")next(r);else start();}).catch(start);
</script></body></html>`;

async function handle(req, res, path, readBody) {
  const html = (code, s) => { res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }); res.end(s); };
  const json = (o) => { res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(o)); };
  const m = /^\/gl\/([a-f0-9]{48})(\/phone|\/code|\/password|\/state)?$/.exec(path);
  if (!m || !valid(m[1])) return html(404, "Havola eskirgan yoki noto'g'ri. Paneldan yangisini oling.");
  if (!m[2]) return req.method === "GET" ? html(200, PAGE) : html(405, "");
  if (m[2] === "/state") return json({ ok: true, step: cur.step });
  if (req.method !== "POST") return html(405, "");
  let body = {};
  try { body = JSON.parse((await readBody(req)) || "{}"); } catch (e) { return json({ ok: false, error: "Xato so'rov" }); }
  const err = (e) => String((e && (e.errorMessage || e.message)) || e).slice(0, 160);
  try {
    if (!configured()) return json({ ok: false, error: "TG_API_ID / TG_API_HASH Render Environment'da yo'q" });
    const apiId = Number(process.env.TG_API_ID), apiHash = process.env.TG_API_HASH;
    const { TelegramClient, Api } = require("telegram");
    const { StringSession } = require("telegram/sessions");
    if (m[2] === "/phone") {
      const phone = String(body.phone || "").replace(/[^\d+]/g, "");
      if (!/^\+\d{9,15}$/.test(phone)) return json({ ok: false, error: "Raqamni +998901234567 shaklida yozing" });
      if (cur.client) { try { await cur.client.disconnect(); } catch (e) {} }
      cur.client = new TelegramClient(new StringSession(""), apiId, apiHash, { connectionRetries: 3 });
      console.log("[gramlogin] ulanmoqda...");
      await cur.client.connect();
      console.log("[gramlogin] kod so'ralmoqda");
      const r = await cur.client.sendCode({ apiId, apiHash }, phone);
      console.log("[gramlogin] kod yuborildi");
      cur.phone = phone; cur.hash = r.phoneCodeHash; cur.step = "code"; cur.tries = 0;
      return json({ ok: true, step: "code" });
    }
    if (!cur.client || cur.step === "phone") return json({ ok: false, error: "Avval telefon raqamni kiriting" });
    if (++cur.tries > 8) { finish(); return json({ ok: false, error: "Juda ko'p urinish. Paneldan yangi havola oling" }); }
    let user;
    if (m[2] === "/code") {
      const code = String(body.code || "").replace(/\D/g, "");
      try {
        const r = await cur.client.invoke(new Api.auth.SignIn({ phoneNumber: cur.phone, phoneCodeHash: cur.hash, phoneCode: code }));
        user = r.user;
      } catch (e) {
        if (e.errorMessage === "SESSION_PASSWORD_NEEDED") { cur.step = "password"; return json({ ok: true, step: "password" }); }
        return json({ ok: false, error: err(e) });
      }
    } else {
      if (cur.step !== "password") return json({ ok: false, error: "Avval kodni kiriting" });
      const pw = String(body.password || "");
      user = await cur.client.signInWithPassword({ apiId, apiHash }, { password: async () => pw, onError: async (e) => { throw e; } });
    }
    const session = cur.client.session.save();
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || "akkaunt";
    process.env.TG_SESSION = session; // darhol ishlaydi; qayta ishga tushganda Render'dagi qiymat kerak
    try { require("./giftsender").reset(); } catch (e) {}
    const esc = (s) => String(s).replace(/[<>&"]/g, "");
    finish();
    return json({ ok: true, step: "done", name: esc(name), session });
  } catch (e) {
    console.error("[gramlogin] xato:", err(e));
    if (cur) cur.lastErr = err(e);
    return json({ ok: false, error: err(e) });
  }
}

module.exports = { createLink, handle, configured, baseUrl };
