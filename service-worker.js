const CACHE_NAME="comfortstudy-v41-evolucao";
const APP_SHELL=[
  "./","./index.html","./index_2.html","./cadastro.html","./recuperar-senha.html",
  "./auth-visual.css","./auth-visual.css?v=20261130-3",
  "./theme-controller.js?v=20261224-unificado","./comfort-aurora.css?v=20261225-evolucao",
  "./auth.js","./firebase-config-v2.js","./firebase-init.js","./support.js",
  "./cloud-sync.js?v=20261225-evolucao","./script.js?v=20261225-evolucao",
  "./extras.js?v=20261225-evolucao","./official-upgrades.js?v=20261225-evolucao",
  "./study-evolution.js?v=20261225-evolucao","./manifest.json",
  "./icons/icon-192.png","./icons/icon-512.png","./icons/brand-mark.png","./icons/brand-mark.png?v=20261130-3"
];
self.addEventListener("install",event=>{
  event.waitUntil(caches.open(CACHE_NAME).then(cache=>cache.addAll(APP_SHELL.map(path=>new Request(path,{cache:"reload"})))).then(()=>self.skipWaiting()));
});
self.addEventListener("activate",event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("comfortstudy-")&&k!==CACHE_NAME).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=="GET"||url.origin!==self.location.origin)return;
  if(request.mode==="navigate"){
    event.respondWith(fetch(request,{cache:"no-cache"}).then(response=>{
      if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy)).catch(()=>{});}
      return response;
    }).catch(async()=>{
      const hit=await caches.match(request,{ignoreSearch:true});
      if(hit)return hit;
      return (await caches.match("./index.html"))||Response.error();
    }));
    return;
  }
  event.respondWith(caches.match(request).then(hit=>hit||fetch(request).then(response=>{
    if(response.ok){const copy=response.clone();caches.open(CACHE_NAME).then(cache=>cache.put(request,copy)).catch(()=>{});}
    return response;
  })));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const client of list)if("focus" in client)return client.focus();
    return clients.openWindow("./index_2.html");
  }));
});
