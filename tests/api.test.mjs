import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../db.mjs';
let app,base,admin,cashier,kitchen,product,table,customer,order,stock;
function request(path,method='GET',body,cookie,origin){
 return fetch(base+'/api/'+path,{method,headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),...(origin?{Origin:origin}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})}).then(async r=>({status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]}));
}
before(async()=>{app=createApp({dbPath:':memory:'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+app.server.address().port;});
after(async()=>{await new Promise(r=>app.server.close(r));});
test('requires authentication before state access',async()=>{
 assert.equal((await request('state')).status,401);assert.equal((await request('auth')).data.setup,true);
});
test('first administrator setup and duplicate setup prevention',async()=>{
 const r=await request('setup','POST',{name:'Owner',username:'admin',password:'coffee-test-123'});assert.equal(r.status,201);admin=r.cookie;assert.ok(admin);
 assert.equal((await request('setup','POST',{name:'Other',username:'other',password:'coffee-test-123'})).status,409);
});
test('starter menu, inventory and tables have persistent IDs', async()=>{
 const r=await request('state','GET',undefined,admin);assert.equal(r.status,200);assert.equal(r.data.products.length,10);assert.equal(r.data.inventory.length,10);assert.equal(r.data.tables.length,8);assert.equal(r.data.orders.length,0);product=r.data.products.find(p=>p.name==='Espresso');table=r.data.tables[0];stock=r.data.inventory.find(i=>i.name==='Espresso beans');
});
test('staff creation, hashed credentials, role permissions',async()=>{
 for(const role of ['cashier','kitchen']){
   const r=await request('staff','POST',{name:role,username:role,password:'coffee-test-123',role},admin);assert.equal(r.status,201);
   const login=await request('login','POST',{username:role,password:'coffee-test-123'});assert.equal(login.status,200);if(role==='cashier')cashier=login.cookie;else kitchen=login.cookie;
 }
 assert.match(app.db.prepare("SELECT password_hash FROM users WHERE username='cashier'").get().password_hash,/^[a-f0-9]{32}:[a-f0-9]{128}$/);
 assert.equal((await request('inventory','POST',{name:'Test'},cashier)).status,403);
 assert.equal((await request('orders','POST',{items:[]},kitchen)).status,403);
 assert.equal((await request('state','GET',undefined,kitchen)).data.inventory,undefined);
});
test('rejects incorrect password and cross-site mutations',async()=>{
 assert.equal((await request('login','POST',{username:'admin',password:'wrongpass'})).status,401);
 assert.equal((await request('customers','POST',{name:'X'},admin,'http://evil.test')).status,403);
});
test('customer creation, table reserve and release',async()=>{
 const c=await request('customers','POST',{name:'Test Customer',phone:'03000000000'},cashier);assert.equal(c.status,201);customer=c.data.id;
 assert.equal((await request('tables/'+table.id+'/reserve','PATCH',{reserved:true},cashier)).status,200);
 let s=(await request('state','GET',undefined,admin)).data;assert.equal(s.tables[0].status,'reserved');
 assert.equal((await request('tables/'+table.id+'/reserve','PATCH',{reserved:false},cashier)).status,200);
});
test('order: backend totals, stock deduction, loyalty, table occupancy',async()=>{
 const r=await request('orders','POST',{type:'dine-in',table_id:table.id,customer_id:customer,payment:'cash',discount:50,tax_rate:10,items:[{product_id:product.id,qty:2}]},cashier);
 assert.equal(r.status,201,JSON.stringify(r.data));order=r.data.id;assert.equal(r.data.subtotal,70000);assert.equal(r.data.discount,5000);assert.equal(r.data.tax,6500);assert.equal(r.data.total,71500);
 const s=(await request('state','GET',undefined,admin)).data;
 assert.equal(s.tables[0].status,'occupied');assert.equal(s.customers[0].points,7);assert.equal(s.inventory.find(i=>i.id===stock.id).qty,stock.qty-36);
});
test('occupied table, invalid discount and stock failure leave transactions unchanged',async()=>{
 const old=app.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n;
 const payload={type:'dine-in',table_id:table.id,payment:'cash',items:[{product_id:product.id,qty:1}]};
 assert.equal((await request('orders','POST',payload,cashier)).status,409);
 assert.equal((await request('orders','POST',{...payload,type:'takeaway',discount:9999},cashier)).status,400);
 const oldQty=app.db.prepare('SELECT qty FROM inventory WHERE id=?').get(stock.id).qty;
 app.db.prepare('UPDATE inventory SET qty=0 WHERE id=?').run(stock.id);
 assert.equal((await request('orders','POST',{...payload,type:'takeaway'},cashier)).status,409);
 app.db.prepare('UPDATE inventory SET qty=? WHERE id=?').run(oldQty,stock.id);
 assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,old);
});
test('kitchen transitions and completed order frees table',async()=>{
 const change=(status,cookie)=>request('orders/'+order+'/status','PATCH',{status},cookie);
 assert.equal((await change('preparing',cashier)).status,403);
 assert.equal((await change('ready',kitchen)).status,409);
 assert.equal((await change('preparing',kitchen)).status,200);
 assert.equal((await change('cancelled',admin)).status,409);
 assert.equal((await change('ready',kitchen)).status,200);
 assert.equal((await change('completed',kitchen)).status,403);
 assert.equal((await change('completed',cashier)).status,200);
 const s=(await request('state','GET',undefined,admin)).data;assert.equal(s.tables[0].status,'available');
});
test('pending cancellation restores ingredient quantities and reverses loyalty',async()=>{
 const before=(await request('state','GET',undefined,admin)).data;
 const r=await request('orders','POST',{type:'takeaway',customer_id:customer,payment:'cash',items:[{product_id:product.id,qty:1}]},cashier);assert.equal(r.status,201);
 assert.equal((await request('orders/'+r.data.id+'/status','PATCH',{status:'cancelled'},cashier)).status,200);
 assert.equal((await request('orders/'+r.data.id+'/status','PATCH',{status:'cancelled'},cashier)).status,409);
 const after=(await request('state','GET',undefined,admin)).data;assert.equal(after.inventory.find(i=>i.id===stock.id).qty,before.inventory.find(i=>i.id===stock.id).qty);assert.equal(after.customers[0].points,before.customers[0].points);
});
test('create ingredients, menu items & recipe, adjust stock and record expense',async()=>{
 const i=await request('inventory','POST',{name:'Test syrup',unit:'ml',qty:100,minimum:10,cost:2},admin);assert.equal(i.status,201);
 const p=await request('products','POST',{name:'Test drink',category:'Drinks',price:400,recipe:[{item_id:i.data.id,qty:20}]},admin);assert.equal(p.status,201);
 assert.equal((await request('inventory/'+i.data.id+'/adjust','POST',{delta:-101,note:'Too much'},admin)).status,400);
 assert.equal((await request('inventory/'+i.data.id+'/adjust','POST',{delta:10,note:'Delivery'},admin)).status,200);
 assert.equal((await request('expenses','POST',{description:'Electric bill',category:'Utilities',amount:1000},admin)).status,201);
 const state=(await request('state','GET',undefined,admin)).data;assert.equal(state.inventory.find(x=>x.id===i.data.id).qty,110);assert.equal(state.expenses[0].amount,100000);
});
test('deactivation revokes sessions, logout revokes session',async()=>{
 const state=(await request('state','GET',undefined,admin)).data,c=state.staff.find(x=>x.role==='cashier');
 assert.equal((await request('staff/'+c.id,'PATCH',{active:false},admin)).status,200);
 assert.equal((await request('state','GET',undefined,cashier)).status,401);
 assert.equal((await request('logout','POST',{},admin)).status,200);
 assert.equal((await request('state','GET',undefined,admin)).status,401);
});
test('database survives close and reopen',()=>{
 const folder=mkdtempSync(join(tmpdir(),'cafeflow-')),path=join(folder,'db.sqlite');
 try{const first=openDb(path);first.prepare('INSERT INTO customers(name) VALUES(?)').run('Persisted');first.close();const second=openDb(path);assert.equal(second.prepare('SELECT name FROM customers').get().name,'Persisted');assert.equal(second.prepare('SELECT COUNT(*) AS n FROM products').get().n,10);second.close();}finally{rmSync(folder,{recursive:true,force:true});}
});
