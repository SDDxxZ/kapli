self.addEventListener('push',event=>{
let payload={};
const raw=event.data?event.data.text():'';
try{payload=raw?JSON.parse(raw):{}}catch(e){payload={body:raw}}
const title=typeof payload.title==='string'?payload.title:'Пора по расписанию';
const options={body:typeof payload.body==='string'?payload.body:'',icon:new URL('./icons/icon-192.png',self.registration.scope).href,badge:new URL('./favicon-32.png',self.registration.scope).href,data:{url:new URL('./',self.registration.scope).href}};
event.waitUntil(self.registration.showNotification(title,options))
});

self.addEventListener('notificationclick',event=>{
event.notification.close();
const appUrl=new URL('./',self.registration.scope).href;
event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(windowClients=>{
for(const client of windowClients){
if(client.url.startsWith(self.registration.scope)&&'focus'in client)return client.focus()
}
return clients.openWindow?clients.openWindow(appUrl):undefined
}))
});
