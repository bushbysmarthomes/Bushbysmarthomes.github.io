const v="https://app.husohost.co.uk",j=18e4,K=6e5,$=2e4,x=1e4,_=40,B=10,N=/^huso-[a-z0-9]{3,12}\.(husohost|husohome)\.co\.uk$|^(huso|bsh)-[a-z0-9]{3,12}\.bushbysmarthomes\.co\.uk$/,
U=/(^|\.)push\.apple\.com$|^fcm\.googleapis\.com$|(^|\.)push\.services\.mozilla\.com$|(^|\.)notify\.windows\.com$/,y=n=>new TextEncoder().encode(n),g=n=>Uint8Array.
from(atob(String(n).replace(/-/g,"+").replace(/_/g,"/")),t=>t.charCodeAt(0)),E=n=>btoa(String.fromCharCode(...typeof n=="string"?y(n):new Uint8Array(n))).replace(
/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""),m=(...n)=>{const t=new Uint8Array(n.reduce((a,i)=>a+i.length,0));let e=0;for(const a of n)t.set(a,e),e+=a.length;
return t},T={name:"ECDH",namedCurve:"P-256"},f=(n,t)=>new Response(JSON.stringify(t),{status:n,headers:{"content-type":"application/json","cache-control":"no-st\
ore","access-control-allow-origin":v,"access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"GET,POST",vary:"origin"}}),b=n=>new Date(
n).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/London"}),R=n=>{const t=Math.max(1,Math.round(n/6e4));if(t<60)return t+(t===1?" \
minute":" minutes");const e=Math.floor(t/60),a=t%60;return e+(e===1?" hour":" hours")+(a?" "+a+" min":"")};async function C(n,t){const[e,a]=await Promise.all([n,
t].map(r=>crypto.subtle.digest("SHA-256",y(r)))),i=new Uint8Array(e),c=new Uint8Array(a);let h=0;for(let r=0;r<i.length;r++)h|=i[r]^c[r];return h===0}function D(n){
try{const t=new URL(n);return t.protocol==="https:"&&!t.port&&!t.username&&N.test(t.hostname)?t.origin:null}catch{return null}}function A(n){try{const t=new URL(
n.endpoint),e=g(n.p256dh),a=g(n.auth);return t.protocol!=="https:"||t.port||t.username||!U.test(t.hostname)||e.length!==65||e[0]!==4||a.length!==16?null:{url:t,
p256dh:e,auth:a}}catch{return null}}async function H(n){try{const t=await fetch(n+"/manifest.json?hq="+Date.now(),{redirect:"manual",signal:AbortSignal.timeout(
1e4),headers:{"user-agent":"Huso-HQ-alerts"},cf:{cacheTtl:0}});if(t.status===200){const e=await t.json().catch(()=>null);return e&&(e.name||e.short_name)?"up":"\
unsure"}try{await t.body?.cancel()}catch{}return t.status===502||t.status===503||t.status===504?"soft":t.status>=500?"gone":"unsure"}catch{return"gone"}}async function S(n,t,e,a){
const i=await crypto.subtle.importKey("raw",t,"HKDF",!1,["deriveBits"]);return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt:n,
info:e},i,a*8))}async function I(n,t){const e=await crypto.subtle.generateKey(T,!0,["deriveBits"]),a=new Uint8Array(await crypto.subtle.exportKey("raw",e.publicKey)),
i=await crypto.subtle.importKey("raw",n.p256dh,T,!1,[]),c=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:i},e.privateKey,256)),h=await S(n.auth,
c,m(y("WebPush: info\0"),n.p256dh,a),32),r=crypto.getRandomValues(new Uint8Array(16)),u=await crypto.subtle.importKey("raw",await S(r,h,y("Content-Encoding: aes\
128gcm\0"),16),"AES-GCM",!1,["encrypt"]),o=await S(r,h,y("Content-Encoding: nonce\0"),12);return m(r,Uint8Array.of(0,0,16,0,a.length),a,new Uint8Array(await crypto.
subtle.encrypt({name:"AES-GCM",iv:o},u,m(y(t),Uint8Array.of(2)))))}async function L(n,t){const e=E(JSON.stringify({typ:"JWT",alg:"ES256"}))+"."+E(JSON.stringify(
{aud:t.origin,exp:Math.floor(Date.now()/1e3)+43200,sub:"mailto:hello@husohome.co.uk"})),a=await crypto.subtle.importKey("jwk",n.jwk,{name:"ECDSA",namedCurve:"P-\
256"},!1,["sign"]);return`vapid t=${e}.${E(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},a,y(e)))}, k=${n.pub}`}let O=!1;class M{constructor(t){this.db=
t}async open(){O||(await this.db.batch([this.db.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)"),this.db.prepare("CREATE TABLE IF \
NOT EXISTS bad (ip TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)")]),O=!0)}raw(t){return this.db.prepare("SELECT v FROM kv WHERE k = ?").bind(t).first(
"v")}async get(t){const e=await this.raw(t);return e==null?void 0:JSON.parse(e)}put(t,e){return this.db.prepare("INSERT INTO kv (k, v) VALUES (?1, ?2) ON CONFLI\
CT (k) DO UPDATE SET v = ?2").bind(t,JSON.stringify(e)).run()}first(t,e){return this.db.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES (?, ?)").bind(t,JSON.stringify(
e)).run()}async change(t,e){await this.first(t,{});for(let a=0;a<8;a++){const i=await this.raw(t),c=JSON.parse(i),h=e(c),r=JSON.stringify(c);if(r===i||(await this.
db.prepare("UPDATE kv SET v = ? WHERE k = ? AND v = ?").bind(r,t,i).run()).meta.changes)return h}throw new Error("busy")}async lock(){const t=Date.now();return!!(await this.
db.prepare("INSERT INTO kv (k, v) VALUES ('lock', ?1) ON CONFLICT (k) DO UPDATE SET v = ?1 WHERE CAST(v AS INTEGER) < ?2").bind(String(t),t-18e4).run()).meta.changes}unlock(){
return this.db.prepare("UPDATE kv SET v = '0' WHERE k = 'lock'").run()}}class P{constructor(t){this.s=new M(t.DB),this.env=t}async key(){let t=await this.s.get(
"vapid");if(!t){const e=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},!0,["sign","verify"]),a=await crypto.subtle.exportKey("jwk",e.privateKey);
t={jwk:{kty:"EC",crv:"P-256",d:a.d,x:a.x,y:a.y},pub:E(m(Uint8Array.of(4),g(a.x),g(a.y)))},await this.s.first("vapid",t),t=await this.s.get("vapid")}return t}async tell(t,e){
const a=await this.key(),i=await this.s.get("phones")||{};let c=0;const h=[];return await Promise.all(Object.entries(i).map(async([r,u])=>{if(e&&r!==e)return;const o=A(
u);if(o)try{const s=await fetch(o.url.href,{method:"POST",redirect:"manual",signal:AbortSignal.timeout(1e4),headers:{authorization:await L(a,o.url),"content-enc\
oding":"aes128gcm","content-type":"application/octet-stream",ttl:"86400",urgency:"high"},body:await I(o,JSON.stringify(t))});s.ok?c++:(s.status===404||s.status===
410)&&h.push(r)}catch{}})),h.length&&await this.s.change("phones",r=>h.forEach(u=>{delete r[u]})),c>0}async check(){if(await this.s.lock())try{const t=await this.
s.get("homes")||{},e=Object.keys(t);if(!e.length)return this.s.put("ran",Date.now());const a=await Promise.all(e.map(s=>H(t[s].url))),i=Date.now();let c,h;const r=await this.
s.change("homes",s=>(c=[],h=[],e.forEach((l,w)=>{const p=s[l],d=a[w];if(!(!p||p.url!==t[l].url)&&(p.last=d,d!=="unsure")){if(d==="up"){p.seen=i,p.told?h.push(l):
(delete p.since,delete p.gone);return}p.since||(p.since=i),d==="gone"?p.gone=p.gone||i:delete p.gone,!p.told&&(p.gone&&i-p.gone>=16e4||i-p.since>=58e4)&&c.push(
l)}}),s)),u=[],o=Object.keys(r);if(c.length>1&&c.length===o.length)await this.tell({title:"No home is answering",body:`All ${c.length} homes went quiet at about\
 ${b(r[c[0]].since)}. That is more likely Cloudflare than every hub at once.`,tag:"hq-all"})&&u.push(...c.map(s=>[s,1]));else for(const s of c){const l=r[s],w=l.
gone?"Its hub, power or broadband is off.":"Its broadband is on, but the hub isn't answering.";await this.tell({title:s+" is offline",body:`No answer since ${b(
l.since)}. ${w}`,tag:"hq-"+s})&&u.push([s,1])}for(const s of h)await this.tell({title:s+" is back",body:`Back at ${b(i)}, after about ${R(i-r[s].since)}.`,tag:"\
hq-"+s})&&u.push([s,0]);u.length&&await this.s.change("homes",s=>{for(const[l,w]of u)s[l]&&(w?s[l].told=i:(delete s[l].told,delete s[l].since,delete s[l].gone))}),
await this.s.put("ran",i)}finally{await this.s.unlock()}}async status(t){const e=await this.s.get("homes")||{},a=await this.s.get("phones")||{};return{on:!!a[t],
phones:Object.keys(a).length,ran:await this.s.get("ran")||null,homes:Object.keys(e).sort().map(i=>({name:i,url:e[i].url,last:e[i].last||null,since:e[i].since||null}))}}async fetch(t){
const e=new URL(t.url).pathname;if(e==="/key")return f(200,{key:(await this.key()).pub});const a=t.headers.get("cf-connecting-ip")||"?",i=Date.now(),c=await this.
env.DB.prepare("SELECT n, at FROM bad WHERE ip = ?").bind(a).first();if(c&&c.n>=8&&i-c.at<15*6e4)return f(429,{error:"wait"});const h=/^Bearer (.{1,200})$/.exec(
t.headers.get("authorization")||"");if(!this.env.HQ_PASS)return f(503,{error:"setup"});if(!h||!await C(h[1],this.env.HQ_PASS))return await this.env.DB.batch([this.
env.DB.prepare("DELETE FROM bad WHERE at < ?").bind(i-15*6e4),this.env.DB.prepare("INSERT INTO bad (ip, n, at) VALUES (?1, 1, ?2) ON CONFLICT (ip) DO UPDATE SET\
 n = n + 1, at = ?2").bind(a,i)]),f(401,{error:"passcode"});c&&await this.env.DB.prepare("DELETE FROM bad WHERE ip = ?").bind(a).run();let r;try{const o=await t.
text();if(o.length>2e4)throw 0;r=JSON.parse(o)}catch{return f(400,{error:"bad"})}if(!r||typeof r!="object")return f(400,{error:"bad"});const u=typeof r.endpoint==
"string"?r.endpoint:"";if(e==="/on"){if(!A(r))return f(400,{error:"phone"});if(!await this.s.change("phones",o=>!o[u]&&Object.keys(o).length>=10?!1:(o[u]={endpoint:u,
p256dh:r.p256dh,auth:r.auth},!0)))return f(409,{error:"full"})}else if(e==="/off")await this.s.change("phones",o=>{delete o[u]});else if(e==="/homes")await this.
s.change("homes",o=>{for(const s of Array.isArray(r.stop)?r.stop:[])delete o[s];for(const s of Array.isArray(r.watch)?r.watch.slice(0,40):[]){const l=s&&D(s.url),
w=s&&typeof s.name=="string"?s.name.trim().slice(0,60):"";!l||!w||(o[w]?o[w].url!==l:Object.keys(o).length<40)&&(o[w]={url:l})}});else if(e==="/test"){if(!await this.
tell({title:"Huso HQ alerts are on",body:"This is a test. A real one says which home is offline and since when.",tag:"hq-test"},u))return f(502,{error:"push"})}else if(e!==
"/status")return f(404,{error:"path"});return f(200,await this.status(u))}}async function k(n){const t=new P(n);return await t.s.open(),t}var F={async fetch(n,t){
const e=new URL(n.url);if(n.method==="OPTIONS")return f(200,{});if(n.method==="GET"&&e.pathname==="/")return f(200,{service:"Huso HQ alerts",ok:!0});if(!(n.method===
"GET"?e.pathname==="/key":n.method==="POST"&&/^\/(on|off|homes|test|status)$/.test(e.pathname)))return f(404,{error:"path"});try{return await(await k(t)).fetch(
n)}catch(a){return console.log("failed: "+(a&&a.message)),f(500,{error:"busy"})}},async scheduled(n,t,e){e.waitUntil(k(t).then(a=>a.check()))}};export{P as Watch,F as default,D as homeUrl,A as phone,H as probe};
