// Laeuft im Proxy-Browser auf Android vor jeder Seite: WebRTC baut eigene Verbindungen am Proxy vorbei auf und
// verraet so die echte IP. Deshalb abschalten, auch in Rahmen, die eine Seite frisch anlegt.
(function(){
  var K=['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCIceTransport'],seen=new WeakSet(),win=window;
  function off(w){K.forEach(function(k){try{Object.defineProperty(w,k,{value:undefined,writable:false,configurable:false});}catch(e){}});}
  function sweep(){for(var i=0;i<win.length;i++){var w=win[i];if(!seen.has(w)){seen.add(w);off(w);}}}
  function after(o,n){var d=o&&Object.getOwnPropertyDescriptor(o,n);if(!d||!d.configurable)return;
    if(typeof d.value==='function'){var f=d.value;d.value={[n](){var r=f.apply(this,arguments);sweep();return r;}}[n];Object.defineProperty(o,n,d);}
    else if(d.set){var s=d.set;d.set=function(v){s.call(this,v);sweep();};Object.defineProperty(o,n,d);}}
  off(win);
  [win.HTMLIFrameElement,win.HTMLFrameElement,win.HTMLObjectElement,win.HTMLEmbedElement].forEach(function(T){if(T)['contentWindow','contentDocument'].forEach(function(p){
    var d=Object.getOwnPropertyDescriptor(T.prototype,p);if(!d||!d.get||!d.configurable)return;var g=d.get;
    d.get=function(){var v=g.call(this);try{off(p==='contentWindow'?v:v.defaultView);}catch(e){}return v;};d.configurable=false;Object.defineProperty(T.prototype,p,d);});});
  var N=['append','prepend','before','after','replaceWith','replaceChildren','insertAdjacentElement','insertAdjacentHTML','innerHTML','outerHTML','setHTMLUnsafe','moveBefore','appendChild','insertBefore','replaceChild','write','writeln','execCommand','insertNode','surroundContents'];
  [win.Node,win.Element,win.HTMLElement,win.CharacterData,win.DocumentFragment,win.ShadowRoot,win.Document,win.HTMLDocument,win.Range].forEach(function(T){if(T)N.forEach(function(n){after(T.prototype,n);});});
  new MutationObserver(sweep).observe(document,{childList:true,subtree:true});
  document.addEventListener('load',function(e){var t=e.target;if(t&&/^(I?FRAME|OBJECT|EMBED)$/.test(t.nodeName))try{off(t.contentWindow);}catch(x){}},true);
})();
