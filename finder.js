/* Fox Proxy: findet Proxys in Text, JSON und auf Webseiten.
   Eine Datei für alles: Einfügen-Feld, Listen-Links, die Seiten der Anbieter (dort zusammen mit anbieter.js) und die Tests in Node. */
var FoxFinder=(function(){
'use strict';
var F={local:false,max:5000}; // local: auch Adressen aus dem eigenen Netz (nur für Tests)
var TYPES=F.types={http:'http',https:'http',socks:'socks5',socks5:'socks5',socks5h:'socks5',socks4:'socks4',socks4a:'socks4'};
var V4=/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/,DOM=/^(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i;
var MASK=/^[*•●·∙⁎＊▪■]{3,}$/,HP='(\\[[0-9a-f:.]+\\]|[a-z0-9_][a-z0-9_.\\-]*)';
var R_AT=new RegExp('^([^:@\\s/]+):(.*)@'+HP+':(\\d{1,5})(?!\\d)','i'),           // user:pass@host:port
  R_BACK=new RegExp('^'+HP+':(\\d{1,5})@([^:@\\s]+):(\\S+)$','i'),                // host:port@user:pass
  R_HOST=new RegExp('^'+HP+':(\\d{1,5})(?!\\d)(?::([^:\\s,;]+):([^\\s,;]+))?','i'), // host:port und host:port:user:pass
  R_LAST=new RegExp('^([^:@\\s/]+):(\\S+):'+HP+':(\\d{1,5})$','i');               // user:pass:host:port

function v4(h){var m=V4.exec(h);return !!m&&+m[1]<256&&+m[2]<256&&+m[3]<256&&+m[4]<256;}
function v6(h){return h.indexOf(':')>0?/^[0-9a-f:.]+$/i.test(h)&&h.split(':').length>2:/^::[0-9a-f:.]+$/i.test(h);}
function isHost(h){return v4(h)||(h.length<254&&DOM.test(h))||v6(h);}
/* Adressen, die auf Webseiten nur Beispiel oder Heimnetz sind */
var SAMPLE=/^(?:1\.2\.3\.4|1\.1\.1\.1|1\.0\.0\.1|8\.8\.[48]\.[48]|12\.34\.56\.78|11\.22\.33\.44|123\.45\.67\.89|(\d+)\.\1\.\1\.\1)$/;
function fake(h){
  if(SAMPLE.test(h))return true;
  if(F.local)return false;
  if(!v4(h))return /(?:^|\.)(?:example\.(?:com|org|net)|localhost|local|test|invalid)$|^(?:your|my)?-?(?:proxy)?-?(?:host|server|domain)\.(?:com|net)$/i.test(h);
  var a=h.split('.').map(Number);
  return a[0]===0||a[0]===10||a[0]===127||a[0]>223||(a[0]===169&&a[1]===254)||(a[0]===172&&a[1]>15&&a[1]<32)||(a[0]===192&&a[1]===168)||(a[0]===100&&a[1]>63&&a[1]<128)||
    (a[0]===192&&a[1]===0&&a[2]===2)||(a[0]===198&&a[1]===51&&a[2]===100)||(a[0]===203&&a[1]===0&&a[2]===113);
}
/* „HTTP“, „SOCKS5“, „HTTP/SOCKS5“ (kann beides: dann findet es der Test heraus) */
function typ(v){
  v=String(v==null?'':v).toLowerCase();
  var h=/\bhttps?\b/.test(v),s=/\bsocks\s?-?(4|5)?a?h?\b/.exec(v);
  return h&&s?'':h?'http':s?(s[1]==='4'?'socks4':'socks5'):'';
}
/* Anbieter, die Land oder Sitzung ins Passwort schreiben: gleicher Zugang, trotzdem jedes Mal ein anderer Proxy */
var PARAM=/[_;-](?:country|cc|region|state|city|session|sessid|sessionid|lifetime|ttl|sid|asn|isp|zone|streaming)[-_=]/i;
function hash(s){var h=5381,i=s.length;while(i)h=(h*33^s.charCodeAt(--i))>>>0;return h.toString(36);}
F.key=function(p){return p.host.toLowerCase()+':'+p.port+(p.user?'@'+p.user+(p.pass&&PARAM.test(p.pass)?'#'+hash(p.pass):''):'');};

function mk(t,h,p,u,w,q){
  p=+p;if(!(p>0&&p<65536))return null;
  h=String(h).replace(/^\[|\]$/g,'');if(!isHost(h))return null;
  u=u==null?'':String(u);w=w==null?'':String(w);
  var x={type:t||'',host:h,port:p,user:u,pass:w,q:q||0};
  if(w&&MASK.test(w)){x.pass='';x.mask=1;}
  if(MASK.test(u))x.user='';
  return x;
}
/* „USERNAME:PASSWORD“ aus der Anleitung ist kein Zugang */
var PH=/^(?:<.*|\{.*|\$\{?\w+\}?|(?:your|my|dein|proxy)?[-_ ]?(?:user(?:[-_ ]?name)?|login|pass(?:word|wort)?|benutzer(?:name)?)(?:[-_].*)?)$/i;
function dec(s){try{return decodeURIComponent(s);}catch(e){return s;}}
/* Ein Wort ohne Leerzeichen, das allein ein Proxy ist */
function one(s){
  s=s.replace(/^[^\s:\/@]*?((?:https?|socks[45]?[ah]?):\/\/)/i,'$1'); // HTTP_PROXY=http://…
  var m=/^([a-z][a-z0-9]{1,9}):\/\/(.+)$/i.exec(s),sc=m?TYPES[m[1].toLowerCase()]||'':'',b=m?m[2]:s,q;
  if(b.indexOf('@')>0){
    if((q=R_AT.exec(b)))return mk(sc,q[3],q[4],m?dec(q[1]):q[1],m?dec(q[2]):q[2],3);
    if((q=R_BACK.exec(b)))return mk(sc,q[1],q[2],q[3],q[4],3);
  }
  q=R_HOST.exec(b);
  if(q&&isHost(q[1].replace(/^\[|\]$/g,''))&&+q[2]<65536)return mk(sc,q[1],q[2],q[3],q[4],q[3]?3:0);
  if((q=R_LAST.exec(b)))return mk(sc,q[3],q[4],q[1],q[2],3);
  return null;
}
F.one=one;

/* ---- Datum ---- */
var MON={jan:1,feb:2,mar:3,'mär':3,mrz:3,apr:4,may:5,mai:5,jun:6,jul:7,aug:8,sep:9,oct:10,okt:10,nov:11,dec:12,dez:12};
function ymd(y,m,d){y=+y;m=+m;d=+d;return y>2009&&y<2200&&m>0&&m<13&&d>0&&d<32?y+'-'+(m<10?'0':'')+m+'-'+(d<10?'0':'')+d:'';}
function iso(t){var d=new Date(t);return ymd(d.getFullYear(),d.getMonth()+1,d.getDate());}
function day(v){
  if(v==null||v===''||typeof v==='boolean')return '';
  if(/^\d{10}(?:\d{3})?$/.test(String(v))){v=+v;return iso(v<1e11?v*1000:v);}
  v=String(v).trim();var m,a,b;
  if((m=/^(\d{4})[-\/](\d\d?)[-\/](\d\d?)(?!\d)/.exec(v)))return ymd(m[1],m[2],m[3]);
  if((m=/^(\d\d?)\.(\d\d?)\.(\d{4})/.exec(v)))return ymd(m[3],m[2],m[1]);
  if((m=/^(\d\d?)[\/-](\d\d?)[\/-](\d{4})/.exec(v))){a=+m[1];b=+m[2];return a>12?ymd(m[3],b,a):b>12||a===b?ymd(m[3],a,b):'';} // 03/04/2027 ist nicht eindeutig
  if((m=/^(?:[a-zäö]+\.?,\s*)?([a-zäö]{3,9})\.?\s+(\d\d?)(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(v))&&(a=MON[m[1].slice(0,3).toLowerCase()]))return ymd(m[3],a,m[2]);
  if((m=/^(?:[a-zäö]+\.?,\s*)?(\d\d?)(?:st|nd|rd|th|\.)?\s+([a-zäö]{3,9})\.?,?\s+(\d{4})/i.exec(v))&&(a=MON[m[2].slice(0,3).toLowerCase()]))return ymd(m[3],a,m[1]);
  if((m=/^(?:in|noch|~)?\s*(\d{1,4})\s*(?:days?|tage?n?|d)\b/i.exec(v)))return iso(Date.now()+m[1]*864e5);
  return '';
}
F.day=day;

/* ---- Beschriftungen ---- */
var LAB=[
  ['user',/^(?:(?:proxy|auth)[\s_-]*)?(?:user(?:[\s_-]*name)?|login|benutzer(?:name)?|nutzername|логин|пользователь)$/i],
  ['pass',/^(?:(?:proxy|auth)[\s_-]*)?(?:pass(?:word|wort)?|pwd|kennwort|пароль)$/i],
  ['sport',/^(?:proxy[\s_-]*)?(?:socks\s?[45]?[\s_-]*port|port[\s_-]*\(?socks\s?[45]?\)?)$/i],
  ['port',/^(?:proxy[\s_-]*)?(?:(?:https?|http\(s\)|http\/s|https?[\/|]https?|ssl|main)[\s_-]*)?(?:ports?|порт)(?:[\s_-]*\(?(?:https?|http\(s\)|http\/s|https?[\/|]https?)\)?)?$/i],
  ['host',/^(?:(?:proxy|server|connection|gateway|entry|verbindungs)[\s_-]*)?(?:host(?:[\s_-]*name)?|server(?:name)?|endpoint|gateway|ip(?:v4)?(?:[\s_-]*(?:address|adresse|addr))?|address|adresse|domain|хост|сервер|айпи)(?:\s*\/\s*(?:ip|host(?:name)?|domain))?$|^prox(?:y|ies)$|^прокси$/i],
  ['type',/^(?:proxy[\s_-]*)?(?:type|protocols?|protokoll|typ|тип|протокол)$/i],
  ['exp',/^(?:(?:date[\s_-]*)?expir(?:es|y|ation|e|ed|ing)(?:[\s_-]*(?:at|on|in|date|time))?|(?:valid|active|paid)[\s_-]*(?:until|till|to)|end(?:s|ing)?[\s_-]*(?:date|on|at)|date[\s_-]*end|until|g(?:ü|ue)ltig[\s_-]*bis|ablauf(?:datum)?|l(?:ä|ae)uft[\s_-]*ab(?:[\s_-]*am)?|renewal[\s_-]*date|next[\s_-]*(?:billing|renewal)(?:[\s_-]*date)?|restlaufzeit|remaining|time[\s_-]*left|действует[\s_-]*до|истекает)$/i]
];
function label(s){
  s=String(s||'').replace(/[:：*]+\s*$/,'').trim();if(!s||s.length>32)return '';
  for(var i=0;i<LAB.length;i++)if(LAB[i][1].test(s))return LAB[i][0];
  return '';
}
F.label=label;
function port(s){s=String(s==null?'':s).trim();return /^\d{1,5}$/.test(s)&&+s>0&&+s<65536?+s:0;}
function word(s){return String(s==null?'':s).trim().replace(/^["'`]+|["'`]+$/g,'');}
function cred(s){return s.length>1&&s.length<200&&!/\s/.test(s);}
/* Aus einem Datensatz (host, port, user, pass, type, exp) einen Proxy machen */
function rec(r,pref,q){
  var h=word(r.host),x=null,p=port(r.port),s=port(r.sport),t=typ(r.type);
  if(!h)return null;
  if(/:\d/.test(h)&&!v6(h))x=one(h);else if(s&&(!p||/^socks/.test(pref)))x=mk(/^socks/.test(pref)?pref:'socks5',h,s);else if(p)x=mk(s?'http':'',h,p);
  if(!x)return null;
  var u=word(r.user),w=word(r.pass);
  if(!x.user&&u&&(cred(u)||MASK.test(u))&&!label(u)){var y=mk(x.type,x.host,x.port,u,cred(w)?w:'',q);if(y)x=y;if(!w)x.mask=1;}
  if(!x.type)x.type=t;
  var e=day(r.exp);if(e)x.exp=e;
  return x;
}

/* ---- Text ---- */
var NOUSER=/^(?:https?|socks[45]?|elite|anonymous|anonym|transparent|yes|no|true|false|ping|speed|latency|uptime|time|port|type|country|last|updated|google|high|medium|low|[a-z]{2})$/i;
function mixed(s){return s.length>4&&/\d/.test(s)&&/[a-z]/i.test(s)&&!/^\d+(?:[.,]\d+)?(?:ms|s|m|h|d|kb|mb|gb|kbps|mbps)$/i.test(s)&&!/^\d+(?:st|nd|rd|th)$/i.test(s);}
function split(l,d){
  if(d==='\t')return l.split('\t').map(word);
  if(d===' ')return l.trim().split(/\s+/);
  var out=[],m,re=d===';'?/\s*(?:"((?:[^"]|"")*)"|([^;]*))\s*(?:;|$)/g:d===','?/\s*(?:"((?:[^"]|"")*)"|([^,]*))\s*(?:,|$)/g:/\s*(?:"((?:[^"]|"")*)"|([^|]*))\s*(?:\||$)/g;
  while((m=re.exec(l))){out.push(m[1]!=null?m[1].replace(/""/g,'"'):word(m[2]));if(re.lastIndex>=l.length)break;if(m[0]==='')re.lastIndex++;}
  return out;
}
/* Kopfzeile einer Tabelle: welche Spalte ist was? */
function head(l){
  if(l.length>600||!/port|порт|prox|host|ip/i.test(l))return null;
  var ds=['\t',';',',','|',' '];
  for(var i=0;i<ds.length;i++){
    if(l.indexOf(ds[i])<0)continue;
    var c={d:ds[i],n:0},a=split(l,ds[i]);
    for(var k=0;k<a.length;k++){var b=label(a[k]);if(b&&c[b]==null){c[b]=k;c.n++;}}
    if(ds[i]===' '&&c.n!==a.length)continue;
    if(c.host!=null&&(c.port!=null||c.sport!=null||(c.user!=null&&c.pass!=null)))return c;
  }
  return null;
}
/**
 * Alle Proxys aus einem Text. o.type: Typ, wenn keiner dabeisteht; o.page: Text einer Webseite (dort viel strenger, damit
 * Uhrzeiten, Versionsnummern und Anmelde-Protokolle nicht als Proxy zählen); o.prefer: 'socks5', wenn es beide Anschlüsse gibt
 */
F.text=function(text,o){
  o=o||{};var out=[],page=!!o.page,pref=o.prefer||'',ls=String(text||'').split(/\r?\n|\r|\u2028/),cols=null,loose=[],i;
  function put(x,line,at){
    if(!x)return false;
    if(page&&x.user&&PH.test(x.user)&&(PH.test(x.pass)||x.mask))return false;
    if(page&&(fake(x.host)||(!v4(x.host)&&!x.user&&!x.mask&&!x.exact)))return false; // Adressen mit Namen nur mit Zugangsdaten
    if(!x.type&&line!=null){
      var re=/\b(socks5|socks4|https?)\b(?!:\/\/)/ig,m,best='';
      while((m=re.exec(line))){if(m.index<at||!best)best=TYPES[m[1].toLowerCase()];if(m.index>at)break;}
      x.type=best;
    }
    delete x.exact;out.push(x);return true;
  }
  for(i=0;i<ls.length&&out.length<F.max*20;i++){
    var raw=ls[i],l=raw.trim();if(!l||(!page&&/^[#;\/]/.test(l)))continue;
    // Tabelle mit Kopfzeile
    var c=head(raw);if(c){cols=c;continue;}
    if(cols){
      var f=cols.d===' '?split(l,' '):split(raw,cols.d);
      if(f.length>1){
        var r={};for(var k in cols)if(k!=='d'&&k!=='n')r[k]=f[cols[k]];
        var y=rec(r,pref,2);if(y){y.exact=1;put(y,r.type||l,0);continue;}
      }
    }
    // curl -x host:port -U name:passwort
    var cu=/(?:^|\s)(?:-U|--proxy-user)[\s=]+["']?([^:\s"']+):([^\s"']+)/.exec(l),cx=cu&&/(?:^|\s)(?:-x|--proxy|--socks5(?:-hostname)?)[\s=]+["']?([^\s"']+)/.exec(l),cp=cx&&one(cx[1]);
    if(cp&&!cp.user){put(mk(/--socks5/.test(l)?'socks5':cp.type,cp.host,cp.port,cu[1],cu[2],3),l,0);continue;}
    // einzelne Wörter: host:port, host:port:user:pass, user:pass@host:port …
    var hits=0,re=/[^\s|]+/g,m,last=null;
    while((m=re.exec(l))){
      var w=m[0].replace(/^["'`(<{,;]+/,'').replace(/["'`)>},;]+$/,'');
      if(w.indexOf(':')<1&&w.charAt(0)!=='[')continue;
      var parts=/[,;]/.test(w)&&w.indexOf('@')<0?w.split(/[,;]+/):[w];
      for(k=0;k<parts.length;k++){
        var x=parts[k].length>6?one(parts[k]):null;
        if(x&&/^[a-z]+:\/\//i.test(parts[k])&&!TYPES[parts[k].split(':')[0].toLowerCase()]&&page)x=null;
        if(x){if(put(x,l,m.index)){hits++;last=x;}continue;}
        // „1.2.3.4:8080 name:passwort“
        var a=/^([^:\s\/]{2,}):([^:\s\/]{4,})$/.exec(parts[k]);
        if(a&&last&&!last.user&&!NOUSER.test(a[1])&&/[a-z]/i.test(a[1])&&mixed(a[2])){last.user=a[1];last.pass=a[2];last.q=1;}
      }
    }
    if(hits)continue;
    // „1.2.3.4 8080“, „1.2.3.4;8080;name;passwort“ – auf Webseiten nur aus Tabellen
    if(!page||raw.indexOf('\t')>0){
      var g=(page?split(raw,'\t'):l.split(/[\s,;|]+/).map(word)).filter(function(s){return s!==':'&&(s||page);});
      for(k=0;k<g.length-1;k++){
        if(!(page?v4(g[k]):v4(g[k])||(k===0&&isHost(g[k])&&!v6(g[k])))||!port(g[k+1])||(page&&g[k+1].length<2))continue;
        var z=mk('',g[k],g[k+1]);if(!z)continue;
        if(g.length>k+3&&cred(g[k+2])&&/[a-z]/i.test(g[k+2])&&!NOUSER.test(g[k+2])&&cred(g[k+3])&&(mixed(g[k+3])||(page&&MASK.test(g[k+3]))))z=mk('',g[k],g[k+1],g[k+2],g[k+3],1);
        if(put(z,l,0)){hits++;break;}
      }
    }
    if(!hits&&!page){m=/(\d{1,3}(?:\.\d{1,3}){3})[:\s,;|]+(\d{2,5})/.exec(l);if(m&&put(mk('',m[1],m[2]),l,m.index))hits++;}
  }
  var pair=null;
  if(/port|порт/i.test(text)||/pass|kennwort|пароль/i.test(text))pair=fields(ls,pref,put);
  // Zugang steht nur einmal auf der Seite und gilt für alle
  if(pair)out.forEach(function(x){if(!x.user){x.user=pair.user;x.pass=pair.pass;x.q=1;}});
  return F.merge(out,o.type);
};
/* Beschriftete Felder („Host: …“, darunter „Port: …“) und Listen, bei denen jede Zelle in einer eigenen Zeile steht */
var ONE=/(?:^|[\s,;|]+)((?:host(?:name)?|server|ip(?:[ -]address)?|endpoint|port|user(?:name)?|login|pass(?:word|wort)?|type|protocol|typ|benutzer(?:name)?)\s*[:=](?!\/\/))/ig;
function fields(ls,pref,put){
  var s=[],i,k;
  for(i=0;i<ls.length&&s.length<40000;i++){
    if(ls[i].indexOf('\t')>=0){var c=ls[i].split('\t');for(k=0;k<c.length;k++)s.push(c[k].trim());}
    else if((k=ls[i].trim())){
      // „IP: … Port: … Login: …“ in einer Zeile
      if(k.length<600&&(k.match(ONE)||[]).length>1)k.replace(ONE,'\n$1').split('\n').forEach(function(z){if((z=z.trim().replace(/[,;|]+$/,'')))s.push(z);});else s.push(k);
    }
  }
  var lab=s.map(label),r={},from=0,pairs={},n=0;
  // Kopf untereinander: Abstand der Spalten merken, dann jede Zeile danach abgreifen
  for(i=0;i<s.length;i++){
    if(lab[i]!=='host')continue;
    var off={},got=0;
    for(k=Math.max(0,i-6);k<Math.min(s.length,i+14);k++)if(lab[k]&&lab[k]!=='host'&&off[lab[k]]==null){off[lab[k]]=k-i;if(Math.abs(k-i)<8)got++;}
    if(off.port==null&&off.sport==null)continue;
    if(isHost(word(s[i+1]||'')))continue; // das ist „Beschriftung, Wert“
    for(k=i+1;k<s.length;k++){
      if(lab[k]==='host')break;
      if(!isHost(word(s[k])))continue;
      var q={host:s[k]},ok=true;for(var b in off)q[b]=s[k+off[b]];
      var x=rec(q,pref,2);if(x){x.exact=1;if(put(x,q.type||'',0))n++;}
    }
  }
  function flush(){
    var x=r.host?rec(r,pref,2):null;
    if(x){x.exact=1;put(x,r.type||'',0);}
    else if(!r.host&&cred(word(r.user))&&cred(word(r.pass))&&r.user&&r.pass&&!MASK.test(word(r.pass)))pairs[word(r.user)+'\n'+word(r.pass)]={user:word(r.user),pass:word(r.pass)};
    r={};
  }
  for(i=0;i<s.length;i++){
    var m=/^([^:：=]{2,32})\s*[:：=]\s*(\S.*)$/.exec(s[i]),l=lab[i],v='';
    if(!l&&m&&(l=label(m[1])))v=m[2].trim();
    else if(l){if(i+1>=s.length||lab[i+1])continue;v=s[++i];m=/^([^:：=]{2,32})\s*[:：=]\s*\S/.exec(v);if(m&&label(m[1])){i--;continue;}}
    else continue;
    if((l==='host'&&!isHost(word(v))&&!one(word(v)))||((l==='port'||l==='sport')&&!port(word(v).split(/[\s,\/|]+/)[0])))continue;
    if(l==='port'||l==='sport')v=word(v).split(/[\s,\/|]+/)[0];
    if(r[l]!=null||(from&&i-from>14)){flush();}
    r[l]=v;from=i;
  }
  flush();
  var ks=Object.keys(pairs);return ks.length===1?pairs[ks[0]]:null;
}

/* ---- JSON: Felder heißen bei jedem Anbieter anders ---- */
function norm(k){return String(k).toLowerCase().replace(/[^a-z0-9]/g,'');}
var JH=['connectip','connecthost','connectionhost','proxyhost','proxyhostname','hostname','host','proxyaddress','proxyip','gateway','endpoint','proxyserver','server','entrypoint','ipaddress','iponly','ip','address','addr','proxy','proxyurl','proxystring','url','connection','connectionstring','dns','domain'],
  JP=['port','proxyport','porthttp','httpport','porthttps','httpsport','porthttphttps','porthttps','portssl','sslport'],
  JS=['portsocks5','socks5port','portsocks','socksport','portsocks4','socks4port'],
  JU=['username','proxyusername','proxyuser','proxylogin','authusername','authuser','authlogin','login','user'],
  JW=['password','proxypassword','proxypass','authpassword','authpass','pass','pwd'],
  JT=['protocol','proxyprotocol','proxytype','type','scheme','protocols'],
  JE=['dateend','expiresat','expireat','expiredat','expiredate','expirydate','expirationdate','dateexpire','dateexpired','dateexpiration','expiration','expires','expire','expiry','validuntil','validto','activeuntil','paiduntil','enddate','endat','endsat','datefinish','unixtimeend','currentperiodend','until'],
  DEAD=/^(?:expired|cancell?ed|inactive|suspended|deleted|refunded|terminated|finished|closed|ended)$/i;
function first(g,ks){for(var i=0;i<ks.length;i++)if(g[ks[i]]!=null&&g[ks[i]]!=='')return g[ks[i]];return null;}
function plain(v){return v&&typeof v==='object'&&!Array.isArray(v);}
function scal(v){return typeof v==='string'||typeof v==='number';}
/* Eigene Felder, dazu die der direkt darunter liegenden Objekte (connection, authentication, ports …) */
function flat(o,deep,skip){
  var g={},ks=Object.keys(o),i,j,v,p,kk;
  for(i=0;i<ks.length;i++){v=o[ks[i]];if(scal(v))g[norm(ks[i])]=v;else if(Array.isArray(v)&&v.length&&v.length<6&&/^(?:ports?|protocols?|types?)$/i.test(ks[i])&&scal(v[0])){p=norm(ks[i]).replace(/s$/,'');if(g[p]==null)g[p]=p==='port'?v[0]:v.join('/');}}
  if(deep)for(i=0;i<ks.length;i++){
    v=o[ks[i]];if(!plain(v)||v===skip)continue;
    p=/^ports?$/i.test(ks[i])?'port':'';kk=Object.keys(v);
    for(j=0;j<kk.length;j++)if(scal(v[kk[j]])){var n=p&&!/port/i.test(kk[j])?p+norm(kk[j]):norm(kk[j]);if(g[n]==null)g[n]=v[kk[j]];}
  }
  return g;
}
function jhost(g){
  for(var i=0;i<JH.length;i++){
    var v=g[JH[i]];if(typeof v!=='string'||v.length<4||v.length>400)continue;v=v.trim();
    if(isHost(v))return {h:v};
    var x=/:\d/.test(v)?one(v):null;if(x)return {x:x};
    var m=/^[a-z][a-z0-9]*:\/\/([^\/:@]+)\/?$/i.exec(v);if(m&&TYPES[v.split(':')[0].toLowerCase()]&&JH[i]!=='url'&&isHost(m[1]))return {h:m[1]};
  }
  return null;
}
function jrec(g,c,pref){
  var h=jhost(g);if(!h)return null;
  var x=h.x,p=port(first(g,JP)),s=port(first(g,JS)),cp=c.ports||{};
  if(!x){
    if(!p&&!s){p=port(first(cp,JP));s=port(first(cp,JS));}
    var ty=typ(first(g,JT));
    if(s&&(!p||/^socks/.test(pref)))x=mk(/^socks/.test(pref)?pref:'socks5',h.h,s);
    else if(p){var by=port(g.port)||port(cp.port)||port(g.proxyport)?ty:'http';x=mk(by||(s?'http':''),h.h,p);}
    if(!x)return null;
  }
  if(!x.type)x.type=typ(first(g,JT));
  if(!x.user){
    var u=first(g,JU),w=first(g,JW),a;
    if(u==null&&w==null&&typeof(a=first(g,['auth','credentials','authentication','userpass']))==='string'&&(a=/^([^:\s]+):(\S+)$/.exec(a))){u=a[1];w=a[2];}
    if(u==null||w==null){u=c.user!=null?c.user:u;w=c.user!=null?c.pass:w;}
    if(u!=null&&u!==''){var y=mk(x.type,x.host,x.port,u,w,3);y.exp=x.exp;if(!w)y.mask=1;x=y;}
  }
  if(x.user)x.q=3;
  var e=day(first(g,JE))||c.exp||'';if(e)x.exp=e;
  return x;
}
F.json=function(j,o){
  o=o||{};var out=[],n=0,page=!!o.page,pref=o.prefer||'',lines=[];
  function put(x){if(x&&!(page&&(fake(x.host)||(!v4(x.host)&&!x.user))))out.push(x);}
  function ctx(o2,g,c){
    var u=first(g,JU),w=first(g,JW),e=day(first(g,JE)),st=first(g,['status','state','statustype','proxystatus']),r={user:c.user,pass:c.pass,exp:e||c.exp,dead:c.dead||DEAD.test(String(st||'')),ports:c.ports};
    if(scal(u)&&scal(w)&&u!==''&&w!==''){r.user=String(u);r.pass=String(w);}
    if(first(g,JP)!=null||first(g,JS)!=null)r.ports=g;
    return r;
  }
  function has(g){return !!jhost(g)&&(port(first(g,JP))||port(first(g,JS))||(jhost(g).x));}
  (function walk(v,c,d){
    if(++n>300000||out.length>F.max*20||d>14)return;
    if(typeof v==='string'){if(v.length>6&&/:\d|\d[\s,;]\d/.test(v))lines.push(v);return;}
    if(!v||typeof v!=='object')return;
    if(Array.isArray(v)){for(var i=0;i<v.length;i++)walk(v[i],c,d+1);return;}
    var own=flat(v,false),all=flat(v,true),ks=Object.keys(v),c2=ctx(v,own,c),kids=[];
    if(!c2.dead){
      ks.forEach(function(k){if(plain(v[k])&&has(flat(v[k],false)))kids.push(k);});
      var x=has(own)||(jhost(own)&&(kids.length<2))?jrec(kids.length===1&&!jhost(own)?all:has(own)?mix(own,all):all,c2,pref):kids.length===1&&!deeper(v[kids[0]])?jrec(mix(flat(v[kids[0]],true),all),c2,pref):null;
      if(x){put(x);ks.forEach(function(k){if(Array.isArray(v[k]))walk(v[k],c2,d+1);});return;}
      // Text in einem Feld: ganze Liste oder ein fertiger Proxy
      ks.forEach(function(k){if(typeof v[k]==='string'&&v[k].length>8&&v[k].length<4e6&&/:\d{2}/.test(v[k]))lines.push(v[k]);});
    }
    if(kids.length>1&&c2.user==null&&first(all,JU)!=null&&first(all,JW)!=null&&!kids.some(function(k){return first(flat(v[k],true),JW)!=null;})){c2.user=String(first(all,JU));c2.pass=String(first(all,JW));}
    ks.forEach(function(k){if(v[k]&&typeof v[k]==='object')walk(v[k],/^ports?$/i.test(k)?c2:sib(v,k,c2),d+1);});
  })(j,{},0);
  function mix(a,b){var g={},k;for(k in b)g[k]=b[k];for(k in a)g[k]=a[k];return g;}
  function deeper(v){return Object.keys(v).some(function(k){return Array.isArray(v[k])&&v[k].length>1&&v[k].some(plain);});}
  /* „ports“ liegt neben der Liste (IPRoyal): an die Einträge weitergeben */
  function sib(v,k,c){
    if(!Array.isArray(v[k]))return c;
    var g=flat(v,true);if(first(g,JP)==null&&first(g,JS)==null)return c;
    return {user:c.user,pass:c.pass,exp:c.exp,dead:c.dead,ports:g};
  }
  if(lines.length)F.text(lines.join('\n'),{page:page,prefer:pref}).forEach(function(x){out.push(x);});
  return F.merge(out,o.type);
};
/* Text oder JSON, je nachdem was kommt */
F.any=function(t,o){
  t=String(t||'').replace(/^\uFEFF/,'');var j=null;
  if(/^\s*[\[{]/.test(t))try{j=JSON.parse(t);}catch(e){}
  return j?F.json(j,o):F.text(t,o);
};

/* ---- Zusammenführen: gleiche Adresse nur einmal, mit Zugangsdaten schlägt ohne, sicher Erkanntes schlägt Geratenes ---- */
F.merge=function(list,def){
  var by={},order=[];
  list.forEach(function(x){
    var k=x.host.toLowerCase()+':'+x.port,l=by[k],i,e;
    if(!l){by[k]=[x];order.push(k);return;}
    var old=l[0];
    if(!x.user){for(i=0;i<l.length;i++)fill(l[i],x);return;}
    if(!old.user){fill(x,old);by[k]=[x];return;}
    var top=Math.max.apply(null,l.map(function(z){return z.q||0;}));
    for(i=0;i<l.length;i++){e=l[i];if(F.key(e)===F.key(x)||(e.user===x.user&&(!e.pass||!x.pass))){if(x.pass&&(!e.pass||(x.q||0)>=(e.q||0))){e.pass=x.pass;e.q=x.q;delete e.mask;}fill(e,x);return;}}
    if((x.q||0)<top)return;
    if((x.q||0)>top){by[k]=[x];fill(x,old);return;}
    l.push(x);
  });
  function fill(a,b){if((!a.type||a.type==='auto')&&b.type)a.type=b.type;if(!a.exp&&b.exp)a.exp=b.exp;}
  var out=[];
  order.forEach(function(k){by[k].forEach(function(x){if(!x.type)x.type=def||'auto';out.push(x);});});
  return out;
};

/* ---- Webseite: sichtbaren Text so aufschreiben, dass Tabellen als Tabellen ankommen ---- */
var SKIP={script:1,style:1,noscript:1,template:1,svg:1,head:1,canvas:1,video:1,audio:1,img:1,option:1,object:1,embed:1},
  ATTR=['data-clipboard-text','data-clipboard','data-copy','data-copy-text','data-text','data-value','data-proxy','data-password','data-pass'];
function attr(el){for(var i=0;i<ATTR.length;i++){var v=el.getAttribute&&el.getAttribute(ATTR[i]);if(v&&!MASK.test(v))return v;}return '';}
/* Felder zum Tippen (Anmeldung!) bleiben außen vor, nur Anzeige-Felder zählen */
function secret(el){
  if(el.readOnly||el.disabled)return false;
  if(el.type==='password')return true;
  var f=el.form;if(!f)return false;
  for(var i=0;i<f.elements.length;i++)if(f.elements[i].type==='password'&&!f.elements[i].readOnly&&!f.elements[i].disabled)return true;
  return false;
}
function val(el){
  var t=(el.localName||'').toLowerCase();
  if(t==='select'){var op=el.options&&el.options[el.selectedIndex];return op?op.text:'';}
  if(t==='input'&&/^(?:hidden|checkbox|radio|button|submit|reset|image|file|range|color)$/.test(el.type))return '';
  return secret(el)?'':String(el.value||'');
}
function kids(el){return Array.prototype.filter.call(el.children,function(c){return !SKIP[c.localName];});}
/* Beschriftung von Knöpfen („Copy“) und Symbol-Schriften gehört nicht zum Wert daneben */
function deco(el){
  var t=el.localName,k=t==='button'||(el.getAttribute&&el.getAttribute('role')==='button'),c=typeof el.className==='string'&&/(?:^|[\s_-])(?:icons?|material-symbols)(?:$|[\s_-])/i.test(el.className);
  return (k||c)&&!/\d[.:]\d|:\d{2}/.test(el.textContent||'');
}
function ptxt(el){return (el.textContent||'').trim();}
/* Listen aus <div>: die Zeile ist das kleinste Element, das eine IP und daneben ihren Port enthält; die Kopfzeile hat gleich viele Spalten */
function grid(root,doc,disp){
  var marks=[],w=doc.createTreeWalker(root,4,null,false),n,max=4000;
  function mark(el){if(marks.indexOf(el)<0)marks.push(el);}
  while((n=w.nextNode())&&max>0){
    var v=n.nodeValue;if(v.length<7||v.length>300||!/\d\.\d{1,3}\.\d/.test(v)||!v4(v.trim()))continue;max--;
    var el=n.parentElement,i,c;
    for(i=0;el&&i<7;i++,el=el.parentElement){
      if(el.localName==='tr'||(el.getAttribute&&el.getAttribute('role')==='row'))break;
      c=kids(el);if(c.length<2||/^inline/.test(disp(c[0])))continue;
      if(!c.some(function(q){return /^\d{2,5}$/.test(ptxt(q))||(q.localName==='input'&&/^\d{2,5}$/.test(q.value||''));}))continue;
      if(c.length>40)break;
      mark(el);
      // Kopfzeile suchen
      var a=el,up;
      for(up=0;a&&up<4;up++,a=a.parentElement){
        for(var s=a.previousElementSibling,t=0;s&&t<60;s=s.previousElementSibling,t++){
          var h=s,hc=kids(h);while(hc.length===1){h=hc[0];hc=kids(h);}
          if(marks.indexOf(h)>=0)break;
          if(hc.length===c.length&&hc.filter(function(q){return label(ptxt(q));}).length>1){mark(h);up=9;break;}
        }
      }
      break;
    }
  }
  return marks;
}
F.lines=function(doc){
  var out=[],cur='',left=80000,win=doc.defaultView||window;
  function nl(){if(cur.trim())out.push(cur.replace(/[ \u00a0]+/g,' ').trim());cur='';}
  function near(n){ // verdecktes Passwort: Wert steckt oft im Kopieren-Knopf daneben
    var el=n.parentElement;
    for(var i=0;el&&i<3;i++,el=el.parentElement){
      var a=attr(el);if(a&&a.length<200&&!/\s/.test(a))return a;
      var q=el.querySelectorAll('['+ATTR.join('],[')+']');
      if(q.length===1&&(a=attr(q[0]))&&a.length<200&&!/\s/.test(a))return a;
      if(q.length>1)return '';
    }
    return '';
  }
  function shown(el){try{return win.getComputedStyle(el).display;}catch(e){return 'block';}}
  function cell(el){var keep=out,k2=cur,r;out=[];cur='';walk(el,true);nl();r=out.join(' ');out=keep;cur=k2;if(!r||MASK.test(r)){var a=attr(el)||'',q=el.querySelectorAll('['+ATTR.join('],[')+']');if(!a&&q.length===1)a=attr(q[0]);if(a&&a.length<200)r=a;}return r.replace(/\t/g,' ');}
  function walk(n,force){
    if(--left<0)return;
    if(n.nodeType===3){var v=n.nodeValue;if(MASK.test(v.trim()))v=near(n)||v;cur+=v.replace(/\s+/g,' ');return;}
    if(n.nodeType!==1)return;
    var t=(n.localName||'').toLowerCase();if(SKIP[t]||deco(n))return;
    if(t==='br'){nl();return;}
    if(t==='input'||t==='textarea'||t==='select'){var x=val(n);if(x){if(t==='textarea'){nl();x.split(/\r?\n/).forEach(function(q){if(q.trim())out.push(q.trim());});}else{if(!force)nl();cur+=(force?' ':'')+x+(force?' ':'');if(!force)nl();}}return;}
    if(t==='iframe'){try{var b=n.contentDocument&&n.contentDocument.body;if(b){nl();walk(b);nl();}}catch(e){}return;}
    var d=force?'block':shown(n);if(d==='none')return;
    if(t==='pre'){nl();String(n.innerText||n.textContent).split(/\r?\n/).forEach(function(q){if(q.trim())out.push(q.trim());});return;}
    if(!force&&(t==='tr'||n.getAttribute('role')==='row'||marks.indexOf(n)>=0)&&!n.querySelector('tr,[role="row"]')){
      nl();var c=kids(n);if(c.length===1&&kids(c[0]).length>1&&t!=='tr')c=kids(c[0]);
      out.push(c.map(function(q){return shown(q)==='none'?'':cell(q);}).join('\t'));return;
    }
    var inl=/^(?:inline|contents|ruby)/.test(d);
    if(!inl)nl();
    if(n.shadowRoot)for(var s=n.shadowRoot.firstChild;s;s=s.nextSibling)walk(s);
    for(var k=n.firstChild;k;k=k.nextSibling)walk(k);
    if(!inl)nl();
  }
  var root=doc.body||doc.documentElement;if(!root)return out;
  var marks=[];try{marks=grid(root,doc,shown);}catch(e){}
  walk(root);nl();
  // Kopieren-Knöpfe, in denen der ganze Proxy steckt
  try{var q=doc.querySelectorAll('['+ATTR.join('],[')+']');for(var i=0;i<q.length&&i<5000;i++){var a=attr(q[i]);if(/:\d{2}/.test(a))a.split(/\r?\n/).forEach(function(z){if(one(z.trim()))out.push(z.trim());});}}catch(e){}
  return out;
};
F.page=function(doc,o){o=o||{};return F.text(F.lines(doc).join('\n'),{page:true,type:o.type,prefer:o.prefer});};
return F;
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FoxFinder;
