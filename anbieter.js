/* Fox Proxy: läuft auf der Seite des Anbieters, zusammen mit finder.js, und merkt sich die Proxys, die dort auftauchen:
   im sichtbaren Text, in den Daten, die die Seite nachlädt, beim Kopieren und beim Herunterladen.
   Es liest nur mit. Eingetippte Passwörter und Anmelde-Felder fasst es nicht an, und es schickt nichts weg. */
(function(){
'use strict';
if(window.top!==window||window.__foxAnb)return;
var got=[],rev=Math.floor(Math.random()*1e9),sig='',last=0,cost=0,lastClick=null,done=[],MAX=4e6;
function nix(){}
function take(list){
  var now=Date.now(),i;
  for(i=0;i<list.length;i++){list[i].u=location.href;list[i].t=now;}
  if(list.length)got=FoxFinder.merge(got.concat(list)).slice(0,FoxFinder.max);
}
function text(t){try{t=String(t==null?'':t);if(t.length>6&&t.length<MAX&&/\d/.test(t))take(FoxFinder.any(t,{page:true}));}catch(e){}}

/* ---- Was die Seite nachlädt ---- */
var KIND=/json|text\/(?:plain|csv)|octet-stream|csv/i;
function look(r){
  try{
    if(!r||!r.headers||r.bodyUsed||!KIND.test(r.headers.get('content-type')||'')||+r.headers.get('content-length')>MAX)return;
    r.clone().text().then(text,nix);
  }catch(e){}
}
try{
  var of=window.fetch;
  if(of)window.fetch=function(){var p=of.apply(this,arguments);try{p.then(look,nix);}catch(e){}return p;};
}catch(e){}
try{
  var os=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send=function(){
    try{this.addEventListener('load',function(){
      try{
        if(!KIND.test(this.getResponseHeader('content-type')||''))return;
        var k=this.responseType;
        if(k===''||k==='text')text(this.responseText);
        else if(k==='json')take(FoxFinder.json(this.response,{page:true}));
        else if(k==='blob')file(this.response);
      }catch(e){}
    });}catch(e){}
    return os.apply(this,arguments);
  };
}catch(e){}

/* ---- Kopieren und Herunterladen ---- */
function file(b){if(!b||!(b.size<MAX)||/image|video|audio|font|pdf|zip|sheet|excel|javascript|css|html/i.test(b.type||''))return;var r=new FileReader();r.onload=function(){text(r.result);};r.readAsText(b);}
/* Nur das Passwort kopiert? Dann gehört es zu der Zeile, in der getippt wurde */
function single(t){
  t=String(t||'').trim();if(t.length<4||t.length>100||/[\s:]/.test(t)||/^[\d.]+$/.test(t)||!lastClick)return;
  var open=got.filter(function(x){return x.mask&&x.user!==t;});if(!open.length)return;
  for(var el=lastClick,i=0;el&&i<9;i++,el=el.parentElement){
    var s=el.textContent||'',hit=open.filter(function(x){return s.indexOf(x.host)>=0;});
    if(hit.length>1)return;
    if(hit.length){hit[0].pass=t;hit[0].q=2;delete hit[0].mask;return;}
  }
}
function copied(t){text(t);try{scan(true);}catch(e){}single(t);}
try{
  var cb=navigator.clipboard,ow=cb&&cb.writeText,oi=cb&&cb.write;
  if(ow)cb.writeText=function(t){copied(t);return ow.apply(cb,arguments);};
  if(oi)cb.write=function(l){try{l.forEach(function(q){if(q.types.indexOf('text/plain')>=0)q.getType('text/plain').then(function(b){var r=new FileReader();r.onload=function(){copied(r.result);};r.readAsText(b);},nix);});}catch(e){}return oi.apply(cb,arguments);};
}catch(e){}
try{
  document.addEventListener('copy',function(){
    try{var a=document.activeElement,t=a&&/^(?:input|textarea)$/i.test(a.tagName)?(a.type==='password'&&!a.readOnly?'':a.value.slice(a.selectionStart||0,a.selectionEnd||0)):String(getSelection());copied(t);}catch(e){}
  },true);
  window.addEventListener('copy',function(e){try{copied(e.clipboardData.getData('text/plain'));}catch(x){}});
  document.addEventListener('click',function(e){
    lastClick=e.target;
    try{var a=e.target.closest&&e.target.closest('a[href^="data:"]');if(a&&a.href.length<MAX){var m=/^data:([^,]*),([\s\S]*)$/.exec(a.href);if(m&&!/image|html/i.test(m[1]))text(/;base64/i.test(m[1])?atob(m[2]):decodeURIComponent(m[2]));}}catch(x){}
  },true);
}catch(e){}
try{var oc=URL.createObjectURL;URL.createObjectURL=function(b){try{if(b instanceof Blob)file(b);}catch(e){}return oc.apply(URL,arguments);};}catch(e){}

/* ---- Was zu sehen ist ---- */
function shown(el){return el.getClientRects().length>0;}
function needLogin(){var q=document.querySelectorAll('input[type=password]');for(var i=0;i<q.length;i++)if(!q[i].readOnly&&!q[i].disabled&&shown(q[i]))return true;return false;}
function scan(now1){
  var now=Date.now();if(!document.body||(!now1&&now-last<Math.max(500,cost*8)))return;
  last=now;
  // Daten, die schon in der Seite stecken
  var q=document.querySelectorAll('script[type="application/json"],[data-page^="{"],[data-props^="{"]');
  for(var i=0;i<q.length&&i<60;i++){
    if(done.indexOf(q[i])>=0)continue;done.push(q[i]);
    var t=q[i].localName==='script'?q[i].textContent:q[i].getAttribute('data-page')||q[i].getAttribute('data-props');
    if(t&&t.length<MAX&&/port/i.test(t))text(t);
  }
  var see=FoxFinder.page(document),keys={};
  see.forEach(function(x){keys[FoxFinder.key(x)]=1;});
  take(see);
  // Welche Seite zeigt sie? Die lädt Fox Proxy später wieder
  got.forEach(function(x){if(keys[FoxFinder.key(x)]||now-x.t<4000)x.u=location.href;});
  cost=Date.now()-now;
}
function state(since){
  try{scan();}catch(e){}
  var s=JSON.stringify(got.map(function(x){return [x.type,x.host,x.port,x.user,x.pass,x.exp,x.mask,x.u];}));
  if(s!==sig){sig=s;rev++;}
  var o={rev:rev,n:got.length,mask:got.filter(function(x){return x.mask;}).length,login:needLogin(),url:location.href,title:document.title.slice(0,120),ready:document.readyState==='complete'};
  if(rev!==since)o.items=got.map(function(x){return {k:FoxFinder.key(x),type:x.type,host:x.host,port:x.port,user:x.user,pass:x.pass,exp:x.exp||'',mask:x.mask||0,q:x.q||0,u:x.u};});
  return JSON.stringify(o);
}
state.text=text;
try{Object.defineProperty(window,'__foxAnb',{value:state});}catch(e){window.__foxAnb=state;}
})();
