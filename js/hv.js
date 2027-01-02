/* The house on the front page (31 Dec 2026, c). One house you can turn. The buttons show what Huso does.
   The 3D is house/index.html in a frame. Until it's ready, or where 3D can't run, the same views show as pictures. */
(function(){"use strict";
var box=document.getElementById("hv");if(!box)return;
var HOST=box.getAttribute("data-mode")==="host",V=box.getAttribute("data-v"),wide=matchMedia("(min-width:901px)");
var B=box.getAttribute("data-base")||"",F=box.getAttribute("data-first")||"start",KS=box.getAttribute("data-keys");
var A={movie:["Film night","The lounge lamps go low and everything else goes off.","",""],dinner:["Dinner","Bright enough in the kitchen, softer in the lounge.","",""],morning:["Morning","Kitchen, hall and lounge on, before you're really awake.","",""],night:["Bedtime","One light left low, the rest off.","",""],front:["","","",""],start:["","This is an example home. Yours would show your own rooms.","",""],
heat:["Heating","Heat the rooms you use and rest the others. Set each room from your phone, or give it a schedule.",'<a href="energy/">What it could save</a>',""],
lights:["Lights","Switch and dim lights from your phone, or put them on a timer. Holiday mode turns some on after dark while you're away.","",""],
leak:["Leak","A sensor under the sink feels water and sends an alert to your phone.","Alerts on your phone come with Huso Care.",["Water leak","Kitchen leak sensor is wet"]],
door:["Door",HOST?"Know if a door opens while the house is empty.":"Know if a door opens while you're out, or gets left open.","Phone alerts come with Huso Care.<br>"+'<a href="safety/">More on safety</a>',["Front door opened","Just now"]],
away:["Away","One tap when you leave. The lights go off and every room drops to a low level you choose.","",""],
arrive:["Arriving","Rooms start warming before check-in, following your bookings.",'<a href="heating/">How the heating works</a>',B?"":["Guests arrive at 16:00","The rooms are warming up"]],
out:["Check-out","When guests leave, every room is turned down so you're not heating an empty house.","",""]};
var K=KS!=null?KS.split(" ").filter(Boolean):HOST?["arrive","out","leak","door"]:["heat","lights","leak","door","away"],now=F,intro=!B&&(F==="start"||F==="arrive"),held=0,up=false,fr=null,H={start:"Drag to turn",front:"Drag to turn",lights:"Tap a light to switch it",movie:"Tap a light to switch it",dinner:"Tap a light to switch it",morning:"Tap a light to switch it",night:"Tap a light to switch it",heat:"Tap a temperature to change it",arrive:"Tap a temperature to change it",away:"Tap a temperature to change it",out:"Tap a temperature to change it"};
function el(t,c,p,h){var e=document.createElement(t);if(c)e.className=c;if(h!=null)e.innerHTML=h;p.appendChild(e);return e}
box.innerHTML="";var v=el("div","hv-v",box),im=el("img","hv-p",v),al=el("div","hv-a",v,'<svg viewBox="-34 -34 68 68" aria-hidden="true"><rect x="-34" y="-34" width="68" height="68" rx="15" fill="#13294B"/><path d="M-16.6,3 L0,-13.6 L16.6,3" fill="none" stroke="#fff" stroke-width="5.9" stroke-linecap="round" stroke-linejoin="round"/><circle cy="15" r="5.8" fill="#F2B33D"/></svg><span><b></b><em></em></span>'),hint=el("div","hv-h",v,""),go=el("button","hv-go",v,"See it in 3D"),bs=el("div","hv-b",box),tx=el("div","hv-t",box);
im.alt="A sample house from above with its rooms open to look into";im.decoding="async";al.setAttribute("aria-hidden","true");bs.setAttribute("role","group");bs.setAttribute("aria-label","See what it does");tx.setAttribute("role","status");
function pic(k){im.src=B+"img/house/"+k+(wide.matches?"-d":"-m")+".webp?v="+V}
function show(k){now=k;[].forEach.call(bs.children,function(b){b.setAttribute("aria-pressed",String(b.__k===k))});var a=A[k];tx.innerHTML="<p>"+a[1]+"</p>"+(a[2]?'<p class="hv-m">'+a[2]+"</p>":"");
 al.classList.remove("on");clearTimeout(show.t);if(a[3]&&(up||!intro||still0()))show.t=setTimeout(function(){al.querySelector("b").textContent=a[3][0];al.querySelector("em").textContent=a[3][1];al.classList.add("on")},up?1300:300);
 if(up){fr.contentWindow.postMessage({hvdo:k},location.origin);hint.textContent=H[k]||"";hint.hidden=!H[k]}else pic(intro?"hello":k)}
/* the first time: the whole house at dusk, then the roof lifts and you see the rooms */
function hello(){if(!intro||matchMedia("(prefers-reduced-motion:reduce)").matches){intro=false;return show(now)}hint.hidden=true;al.classList.remove("on");clearTimeout(show.t);fr.contentWindow.postMessage({hvdo:"hello"},location.origin);held=setTimeout(function(){held=0;intro=false;if(now!==F)return;fr.contentWindow.postMessage({hvdo:F,slow:1},location.origin);setTimeout(function(){if(now!==F)return;hint.textContent=H[F]||"";hint.hidden=!H[F];var a=A[F];if(a[3]){al.querySelector("b").textContent=a[3][0];al.querySelector("em").textContent=a[3][1];al.classList.add("on")}},3200)},1300)}
K.forEach(function(k){var b=el("button","",bs,A[k][0]);b.type="button";b.__k=k;b.addEventListener("click",function(){clearTimeout(held);intro=false;show(now===k&&F==="start"?"start":k)})});
hint.hidden=true;go.type="button";go.hidden=true;go.addEventListener("click",function(){go.hidden=true;load()});
function still0(){return matchMedia("(prefers-reduced-motion:reduce)").matches}
function still(){hint.hidden=true;go.hidden=true}
function gl(){try{var c=document.createElement("canvas");return !!(window.WebGLRenderingContext&&(c.getContext("webgl2")||c.getContext("webgl")))}catch(e){return false}}
function load(){if(fr)return;var n=navigator.connection||{};if(!gl()||n.saveData||/2g/.test(n.effectiveType||""))return still();
 hint.hidden=false;hint.textContent="Loading the 3D house…";fr=document.createElement("iframe");fr.title="A 3D house you can turn";fr.src=B+"house/index.html?v="+V+(phone?"&m=1":"")+(intro&&!still0()?"&k=hello":"");v.insertBefore(fr,al);setTimeout(function(){if(!up)still()},30000)}
addEventListener("message",function(e){if(!fr||e.source!==fr.contentWindow||e.origin!==location.origin||!e.data)return;var m=e.data.hv;
 if(m==="fail"){fr.remove();return still()}if(m==="up"&&!up){up=true;v.classList.add("up");hello()}
 if(m==="drag"||m==="tap"){hint.hidden=true;if(held){clearTimeout(held);held=0;intro=false;show(now)}}});
wide.addEventListener&&wide.addEventListener("change",function(){if(!up)pic(now)});
if(B)for(var q in A){A[q][2]=A[q][2].replace(/(<br>)?<a .*?<\/a>/,"")}
if(!K.length)bs.hidden=true;show(F);
var phone=!wide.matches;
function soon(){if(phone){if(gl())go.hidden=false;return}if(!B||!("IntersectionObserver" in window))return setTimeout(load,400);var o=new IntersectionObserver(function(e){if(e[0].isIntersecting){o.disconnect();setTimeout(load,400)}},{rootMargin:"150px"});o.observe(v)}
if(document.readyState==="complete")soon();else addEventListener("load",soon);
})();
