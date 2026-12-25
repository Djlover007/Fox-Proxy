'use strict';
// Stellt der Oberflaeche dieselben Plugins bereit wie Capacitor auf Android.
const { contextBridge, ipcRenderer } = require('electron');

function call(ch) {
  return async a => {
    const r = await ipcRenderer.invoke(ch, a || {});
    if (r && r.__err) throw new Error(r.__err);
    return r;
  };
}
function listen(prefix) {
  return (name, cb) => {
    const fn = (e, d) => { try { cb(d); } catch (x) {} };
    ipcRenderer.on(prefix + name, fn);
    return Promise.resolve({ remove: () => ipcRenderer.removeListener(prefix + name, fn) });
  };
}
const P = {};
['runStart', 'runStop', 'runState', 'runAck', 'speed', 'myIp', 'fetchText', 'api', 'clip', 'copy', 'shareText', 'saveText', 'openUrl', 'openBrowser', 'siteOpen', 'siteLoad', 'siteForget', 'siteKeep',
  'setWatch', 'watchNow', 'getWatch', 'notifyPerm', 'getShared', 'secSet', 'secGet', 'localStart', 'localStop', 'localStatus', 'localPool'].forEach(m => { P[m] = call('proxy:' + m); });
P.addListener = listen('ev:');

contextBridge.exposeInMainWorld('FOX_WIN', true);
contextBridge.exposeInMainWorld('Capacitor', {
  isNativePlatform: () => true,
  getPlatform: () => 'windows',
  Plugins: {
    Proxy: P,
    Updater: { info: call('upd:info'), download: call('upd:download'), install: call('upd:install'), addListener: listen('ev:updater:') }
  }
});
