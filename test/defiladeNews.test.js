import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeMessages,parseNews,translateNews,deliverNews} from '../utility/defiladeNews.js';
const article={id:'123',date:2,title:'Patch 2.0',body:'15 changes https://example.com/a',url:'https://store.steampowered.com/news/app/5246700/',images:[]};
test('only official game news, HTML/BBCode normalized',()=>{
 const n={appid:5246700,gid:'123',date:2,title:'Patch',feedname:'steam_community_announcements',url:article.url,contents:'[p]hello[/p][img src="{STEAM_CLAN_IMAGE}/123/img.png"][/img]'};
 const result=parseNews({appnews:{appid:5246700,newsitems:[n,{...n,appid:1},{...n,url:'https://example.com/'}]}});
 assert.equal(result.length,1);assert.equal(result[0].body,'hello');assert.match(result[0].images[0],/^https:/);
});
test('translation preserves all numeric literals',async()=>{
 const stub=async()=>({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({title:'Обновление 2.0',body:'15 изменений'})}]}]});
 await assert.rejects(()=>translateNews({...article,body:'15 changes, 30 fixes'},'fake','fake',stub),/Missing numeric/);
 assert.equal((await translateNews(article,'fake','fake',stub)).body,'15 изменений');
});
test('limits, no pings, links and deterministic nonce',()=>{
 const out=makeMessages(article,{title:'Обновление 2.0',body:('🚀 '+ 'а'.repeat(100)+'\n').repeat(150)+'@everyone'});
 assert.ok(out.length>1);
 for(const msg of out){assert.ok(msg.embeds[0].description.length<=3800); assert.ok(msg.embeds[0].description.length+msg.embeds[0].title.length+msg.embeds[0].footer.text.length<=6000);assert.deepEqual(msg.allowedMentions,{parse:[]});assert.ok(!msg.embeds[0].description.includes('@everyone'));}
 assert.ok(out.at(-1).embeds[0].description.includes('https://example.com/a'));
 assert.equal(out[0].nonce,makeMessages(article,{title:'Обновление 2.0',body:'test'})[0].nonce);
});
function memory(){
 const rows=new Map();const match=(r,q)=>r&&Object.entries(q).every(([k,v])=>typeof v==='object'&&v!==null&&'$lt'in v?r[k]<v.$lt:r[k]===v);
 const update=(r,u)=>{Object.assign(r,u.$set||{});for(const [k,v]of Object.entries(u.$inc||{}))r[k]=(r[k]||0)+v;};
 return {rows,findOne:async q=>structuredClone(rows.get(q._id)||null),updateOne:async(q,u,o)=>{let r=rows.get(q._id);if(!r&&o?.upsert){r={_id:q._id,...u.$setOnInsert};rows.set(r._id,r);}if(match(r,q))update(r,u);},insertOne:async r=>{if(rows.has(r._id))throw Object.assign(new Error(),{code:11000});rows.set(r._id,structuredClone(r));},findOneAndUpdate:async(q,u)=>{const r=rows.get(q._id);if(!match(r,q))return null;update(r,u);return structuredClone(r);}};
}
test('baseline and dedup with genuine delivery path',async()=>{
 const db=memory();let calls=0;let sent=0;const channel={send:async()=>({id:String(++sent)})};const trans=async()=>{calls++;return{title:'Патч 2.0',body:'15 изменений'}};
 const old={...article,id:'122',date:1};
 await deliverNews(db,channel,[old],trans); assert.equal(calls,0);
 await deliverNews(db,channel,[old,article],trans); await deliverNews(db,channel,[old,article],trans);
 assert.equal(calls,1);assert.equal(sent,1);
});
test('unknown delivery never silently repeated',async()=>{
 const db=memory();let sent=0;const channel={send:async()=>{sent++;throw new Error('timeout');}};const trans=async()=>({title:'Патч',body:'15 изменений'});
 await deliverNews(db,channel,[{...article,id:'122',date:1}],trans);
 await deliverNews(db,channel,[article],trans);await deliverNews(db,channel,[article],trans);
 assert.equal(sent,1);assert.equal(db.rows.get('article:123').status,'sending');
});

test('transient errors retry after backoff once per claim and respect daily budget',async()=>{
 const db=memory(), id='article:123';let calls=0,sent=0;
 const run=()=>deliverNews(db,{send:async()=>({id:String(++sent)})},[article],async()=>{
   if(++calls===1)throw Object.assign(new Error(),{code:'HTTP_429'});
   return {title:'Патч',body:'Исправления'};
 });
 await deliverNews(db,null,[{...article,date:1}],null);
 await run();await run();assert.equal(calls,1);
 const budget=[...db.rows.values()].find(r=>r._id.startsWith('calls:'));
 db.rows.get(id).nextAttempt=0;budget.count=8;await run();assert.equal(calls,1);
 budget.count=1;await Promise.all([run(),run()]);await run();
 assert.equal(calls,2);assert.equal(sent,1);
});
test('bounded retries, permanent authorization and quota failures',async()=>{
 for(const [code,count] of [['HTTP_503',3],['HTTP_401',1],['QUOTA',1]]){
  const db=memory();let calls=0;
  await deliverNews(db,null,[{...article,date:1}],null);
  for(let i=0;i<5;i++){
   await deliverNews(db,null,[article],async()=>{calls++;throw Object.assign(new Error(),{code})});
   db.rows.get('article:123').nextAttempt=0;
  }
  assert.equal(calls,count);assert.equal(db.rows.get('article:123').status,'translation_failed');
 }
});
test('store event IDs differ from feed IDs and developer link is clickable',async()=>{
 const {withStoreLinks}=await import('../utility/defiladeNews.js');
 const event={appid:5246700,event_name:article.title,announcement_body:{posttime:article.date},gid:'987654321987654321'};
 const [a]=withStoreLinks([article],[event]);
 assert.equal(a.id,article.id);
 assert.equal(a.url,'https://store.steampowered.com/news/app/5246700/view/'+event.gid);
 assert.throws(()=>withStoreLinks([article],[event,event]));
 assert.throws(()=>withStoreLinks([article],[{...event,appid:1}]));
 assert.ok(makeMessages(a,a)[0].embeds[0].description.endsWith('[Defilade](https://discord.gg/ZnqM9fcaAp)'));
});
