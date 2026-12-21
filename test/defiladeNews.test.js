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
