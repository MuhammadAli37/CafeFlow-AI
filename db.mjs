import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const money = v => Math.round(Number(v) * 100);
export const now = () => new Date().toISOString();
export function fail(message, status = 400) { const err = new Error(message); err.status = status; throw err; }
export function str(v, label, max=100, optional=false) {
  if (typeof v !== 'string' || (!optional && !v.trim()) || v.trim().length > max || /[\u0000-\u001f]/.test(v)) fail(label + ' is invalid.');
  return v.trim();
}
export function num(v, label, min=0, max=1e7) {
  if (!['number','string'].includes(typeof v) || typeof v === 'string' && !v.trim()) fail(label + ' is invalid.');
  const n=Number(v); if (!Number.isFinite(n)||n<min||n>max) fail(label + ' is invalid.');
  return n;
}
export function id(v, label='ID') {
  const n=num(v,label,1,1e9); if(!Number.isInteger(n)) fail(label+' must be an integer.'); return n;
}
export function hashPassword(password) {
  const pass=str(password,'Password',128);
  if(pass.length<8) fail('Password must contain at least 8 characters.');
  const salt=randomBytes(16).toString('hex');
  return salt+':'+scryptSync(pass,salt,64).toString('hex');
}
export function verifyPassword(password, encoded) {
  if(typeof password!=='string'||password.length>128) return false;
  try {const [salt,hash]=encoded.split(':'); const a=scryptSync(password.trim(),salt,64), b=Buffer.from(hash,'hex'); return a.length===b.length&&timingSafeEqual(a,b)} catch {return false}
}
export function txn(db, fn) {
  db.exec('BEGIN IMMEDIATE'); try {const result=fn(); db.exec('COMMIT'); return result;} catch(e) {db.exec('ROLLBACK'); throw e;}
}

export function openDb(path) {
  if(path!==':memory:') mkdirSync(dirname(path),{recursive:true});
  const db=new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL COLLATE NOCASE, name TEXT NOT NULL, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','cashier','kitchen')), active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS inventory(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL COLLATE NOCASE, unit TEXT NOT NULL, qty REAL NOT NULL CHECK(qty>=0), minimum REAL NOT NULL CHECK(minimum>=0), cost INTEGER NOT NULL CHECK(cost>=0));
    CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>=0), active INTEGER NOT NULL DEFAULT 1, image TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS recipes(product_id INTEGER NOT NULL REFERENCES products(id), item_id INTEGER NOT NULL REFERENCES inventory(id), qty REAL NOT NULL CHECK(qty>0), PRIMARY KEY(product_id,item_id));
    CREATE TABLE IF NOT EXISTS tables(id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, seats INTEGER NOT NULL, reserved INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', points INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, cashier_id INTEGER NOT NULL REFERENCES users(id), table_id INTEGER REFERENCES tables(id), customer_id INTEGER REFERENCES customers(id), type TEXT NOT NULL, status TEXT NOT NULL, payment TEXT NOT NULL, subtotal INTEGER NOT NULL, discount INTEGER NOT NULL, tax INTEGER NOT NULL, total INTEGER NOT NULL, cogs INTEGER NOT NULL, points INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id), product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL, qty INTEGER NOT NULL, price INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS stock_usage(order_id INTEGER NOT NULL REFERENCES orders(id), item_id INTEGER NOT NULL REFERENCES inventory(id), qty REAL NOT NULL, PRIMARY KEY(order_id,item_id));
    CREATE TABLE IF NOT EXISTS expenses(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount>=0));
    CREATE TABLE IF NOT EXISTS stock_changes(id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES inventory(id), delta REAL NOT NULL, note TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  if(!db.prepare("SELECT 1 FROM settings WHERE key='initialized'").get()) txn(db,()=>{
    const inv=db.prepare('INSERT INTO inventory(name,unit,qty,minimum,cost) VALUES(?,?,?,?,?)');
    const ingredients=[['Espresso beans','g',5000,700,500],['Milk','ml',15000,2000,25],['Chocolate syrup','ml',2000,250,80],['Tea leaves','g',1000,150,200],['Croissant','pcs',35,8,14000],['Brownie','pcs',24,6,12000],['Bread slices','pcs',60,12,1800],['Chicken filling','g',3000,400,160],['Lemonade','ml',8000,1200,22],['Cheesecake','pcs',16,4,22000]];
    const ids=ingredients.map(x=>Number(inv.run(...x).lastInsertRowid));
    const prod=db.prepare('INSERT INTO products(name,category,price) VALUES(?,?,?)'), rec=db.prepare('INSERT INTO recipes VALUES(?,?,?)');
    const options=[
      ['Espresso','Coffee',350,[[0,18]]],['Cappuccino','Coffee',550,[[0,18],[1,150]]],
      ['Iced Latte','Coffee',650,[[0,18],[1,200]]],['Mocha','Coffee',690,[[0,18],[1,180],[2,25]]],
      ['Karak Chai','Tea',250,[[3,6],[1,100]]],['Iced Lemonade','Cold drinks',420,[[8,250]]],
      ['Butter Croissant','Bakery',450,[[4,1]]],['Chocolate Brownie','Desserts',480,[[5,1]]],
      ['Chicken Sandwich','Food',850,[[6,2],[7,110]]],['Cheesecake','Desserts',720,[[9,1]]]
    ];
    for(const [name,category,price,recipe] of options){const p=Number(prod.run(name,category,money(price)).lastInsertRowid); for(const [i,q] of recipe)rec.run(p,ids[i],q);}
    for(let i=1;i<=8;i++) db.prepare('INSERT INTO tables(name,seats) VALUES(?,?)').run('Table '+String(i).padStart(2,'0'),i<=4?2:4);
    db.prepare('INSERT INTO settings VALUES(?,?)').run('initialized','1');
  });
  return db;
}

export function userPublic(user) {return {id:user.id,username:user.username,name:user.name,role:user.role};}
export function createUser(db,data,roleOverride) {
  const name=str(data.name,'Name',80),username=str(data.username,'Username',40).toLowerCase(),role=roleOverride||data.role;
  if(!/^[a-z0-9_.-]+$/.test(username)) fail('Username may contain letters, digits, dots, underscores and hyphens.');
  if(!['admin','cashier','kitchen'].includes(role)) fail('Invalid role.');
  if(db.prepare('SELECT id FROM users WHERE username=?').get(username)) fail('Username already exists.',409);
  const r=db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)').run(username,name,hashPassword(data.password),role);
  return userPublic(db.prepare('SELECT * FROM users WHERE id=?').get(Number(r.lastInsertRowid)));
}

export function tableRows(db) {
  return db.prepare(`SELECT t.*, CASE WHEN EXISTS(SELECT 1 FROM orders o WHERE o.table_id=t.id AND o.status IN ('pending','preparing','ready')) THEN 'occupied' WHEN reserved=1 THEN 'reserved' ELSE 'available' END AS status FROM tables t ORDER BY id`).all();
}
export function ordersRows(db) {
  const orders=db.prepare(`SELECT o.*, u.name AS cashier_name, t.name AS table_name, c.name AS customer_name FROM orders o JOIN users u ON u.id=o.cashier_id LEFT JOIN tables t ON t.id=o.table_id LEFT JOIN customers c ON c.id=o.customer_id ORDER BY o.id DESC`).all();
  const lookup=new Map();
  for(const item of db.prepare('SELECT * FROM order_items ORDER BY id').all()) {if(!lookup.has(item.order_id))lookup.set(item.order_id,[]);lookup.get(item.order_id).push(item);}
  return orders.map(o=>({...o,items:lookup.get(o.id)||[]}));
}
export function snapshot(db,user) {
  const orders=ordersRows(db);
  if(user.role==='kitchen') return {user:userPublic(user),orders:orders.filter(o=>['pending','preparing','ready'].includes(o.status)).map(o=>({id:o.id,created_at:o.created_at,type:o.type,status:o.status,table_name:o.table_name,items:o.items.map(i=>({name:i.name,qty:i.qty}))}))};
  const products=db.prepare('SELECT * FROM products ORDER BY category,name').all();
  const tables=tableRows(db),customers=db.prepare('SELECT * FROM customers ORDER BY name').all();
  if(user.role==='cashier') return {user:userPublic(user),orders:orders.map(({cogs,...o})=>o),products:products.filter(p=>p.active),tables,customers};
  const recipes=db.prepare('SELECT * FROM recipes ORDER BY item_id').all();
  return {user:userPublic(user),orders,products,tables,customers,recipes,inventory:db.prepare('SELECT * FROM inventory ORDER BY name').all(),expenses:db.prepare('SELECT * FROM expenses ORDER BY id DESC').all(),staff:db.prepare('SELECT id,username,name,role,active FROM users ORDER BY id').all(),stockChanges:db.prepare('SELECT sc.*,i.name AS item_name,i.unit FROM stock_changes sc JOIN inventory i ON i.id=sc.item_id ORDER BY sc.id DESC LIMIT 100').all()};
}

export function saveProduct(db,data,productId) {
  const name=str(data.name,'Product name'),category=str(data.category,'Category',50),price=money(num(data.price,'Price',0.01,100000));
  let image=data.image||'';
  if(typeof image!=='string'||image.length>280000|| (image&&!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image))) fail('Select a JPEG, PNG or WebP image under 200 KB.');
  if(!Array.isArray(data.recipe)||data.recipe.length>30) fail('Recipe must be a list.');
  const recipe=new Map();
  for(const r of data.recipe){const itemId=id(r.item_id,'Ingredient'); const qty=num(r.qty,'Recipe quantity',0.001,1e6); if(recipe.has(itemId))fail('Duplicate ingredient.'); if(!db.prepare('SELECT id FROM inventory WHERE id=?').get(itemId))fail('Ingredient does not exist.');recipe.set(itemId,qty);}
  return txn(db,()=>{
    let pid=productId;
    if(pid){if(!db.prepare('SELECT id FROM products WHERE id=?').get(pid))fail('Product not found.',404);db.prepare('UPDATE products SET name=?,category=?,price=?,active=?,image=? WHERE id=?').run(name,category,price,data.active===false?0:1,image,pid);}
    else pid=Number(db.prepare('INSERT INTO products(name,category,price,active,image) VALUES(?,?,?,?,?)').run(name,category,price,data.active===false?0:1,image).lastInsertRowid);
    db.prepare('DELETE FROM recipes WHERE product_id=?').run(pid);
    for(const [i,q] of recipe) db.prepare('INSERT INTO recipes VALUES(?,?,?)').run(pid,i,q);
    return {id:pid};
  });
}
export function saveInventory(db,data,itemId){
  const name=str(data.name,'Ingredient'),unit=str(data.unit,'Unit',20),minimum=num(data.minimum,'Low-stock threshold'),cost=money(num(data.cost,'Unit cost',0,100000));
  const existing=db.prepare('SELECT id FROM inventory WHERE name=? COLLATE NOCASE').get(name);
  if(existing&&existing.id!==itemId)fail('Ingredient name already exists.',409);
  if(itemId){const old=db.prepare('SELECT * FROM inventory WHERE id=?').get(itemId);if(!old)fail('Ingredient not found.',404);if(old.unit!==unit)fail('Unit cannot be changed after creation.');db.prepare('UPDATE inventory SET name=?,minimum=?,cost=? WHERE id=?').run(name,minimum,cost,itemId);return {id:itemId};}
  const qty=num(data.qty,'Opening quantity');
  return {id:Number(db.prepare('INSERT INTO inventory(name,unit,qty,minimum,cost) VALUES(?,?,?,?,?)').run(name,unit,qty,minimum,cost).lastInsertRowid)};
}
export function adjustInventory(db,itemId,data){
  const delta=num(data.delta,'Adjustment',-1e7,1e7),note=str(data.note,'Reason',200);
  if(delta===0)fail('Enter a nonzero adjustment.');
  return txn(db,()=>{const item=db.prepare('SELECT * FROM inventory WHERE id=?').get(itemId);if(!item)fail('Ingredient not found.',404); if(item.qty+delta<0)fail('Adjustment would make stock negative.'); db.prepare('UPDATE inventory SET qty=ROUND(qty+?,6) WHERE id=?').run(delta,itemId);db.prepare('INSERT INTO stock_changes(created_at,item_id,delta,note) VALUES(?,?,?,?)').run(now(),itemId,delta,note);return {ok:true};});
}
export function saveCustomer(db,data,cid){
  const name=str(data.name,'Customer name'),phone=str(data.phone||'','Phone',50,true);
  if(cid){if(!db.prepare('SELECT id FROM customers WHERE id=?').get(cid))fail('Customer not found.',404);db.prepare('UPDATE customers SET name=?,phone=? WHERE id=?').run(name,phone,cid);return {id:cid};}
  return {id:Number(db.prepare('INSERT INTO customers(name,phone) VALUES(?,?)').run(name,phone).lastInsertRowid)};
}
export function saveTable(db,data,tid){
  const name=str(data.name,'Table name',40),seats=id(data.seats,'Seats');if(seats>50)fail('Maximum 50 seats.');
  if(db.prepare('SELECT id FROM tables WHERE name=? AND id!=?').get(name,tid||0)) fail('Table name already exists.');
  if(tid){if(!db.prepare('SELECT id FROM tables WHERE id=?').get(tid))fail('Table not found.',404);db.prepare('UPDATE tables SET name=?,seats=? WHERE id=?').run(name,seats,tid);return {id:tid};}
  return {id:Number(db.prepare('INSERT INTO tables(name,seats) VALUES(?,?)').run(name,seats).lastInsertRowid)};
}
export function reserveTable(db,tid,reserved){
  const table=tableRows(db).find(t=>t.id===tid);if(!table)fail('Table not found.',404);if(table.status==='occupied')fail('Table is occupied.',409);
  db.prepare('UPDATE tables SET reserved=? WHERE id=?').run(reserved?1:0,tid);return {ok:true};
}
export function createOrder(db,user,data){
  const type=data.type, payment=data.payment;
  if(!['dine-in','takeaway'].includes(type)||!['cash','card','other'].includes(payment))fail('Choose service and payment types.');
  if(!Array.isArray(data.items)||data.items.length===0||data.items.length>100)fail('Add at least one item.');
  const quantities=new Map();
  for(const item of data.items){const pid=id(item.product_id,'Product'),qty=id(item.qty,'Quantity');if(qty>100|| (quantities.get(pid)||0)+qty>100)fail('Maximum 100 units per product.');quantities.set(pid,(quantities.get(pid)||0)+qty);}
  const tableId=type==='dine-in'?id(data.table_id,'Table'):null,customerId=data.customer_id?id(data.customer_id,'Customer'):null;
  const taxRate=num(data.tax_rate??0,'Tax rate',0,100),discount=money(num(data.discount??0,'Discount',0,1e7));
  return txn(db,()=>{
    if(tableId){const table=tableRows(db).find(t=>t.id===tableId);if(!table||table.status!=='available')fail('Select an available table; release reservations first.',409);}
    if(customerId&&!db.prepare('SELECT id FROM customers WHERE id=?').get(customerId))fail('Customer not found.');
    let subtotal=0,cogs=0;const lines=[],usage=new Map();
    for(const [pid,qty] of quantities){
      const p=db.prepare('SELECT * FROM products WHERE id=? AND active=1').get(pid);if(!p)fail('A menu item is unavailable.',409);
      subtotal+=p.price*qty;lines.push({pid,qty,name:p.name,price:p.price});
      for(const r of db.prepare('SELECT r.*,i.cost FROM recipes r JOIN inventory i ON i.id=r.item_id WHERE product_id=?').all(pid)){const used=r.qty*qty;usage.set(r.item_id,(usage.get(r.item_id)||0)+used);cogs+=used*r.cost;}
    }
    if(discount>subtotal)fail('Discount cannot exceed subtotal.');
    for(const [iid,qty] of usage){const i=db.prepare('SELECT * FROM inventory WHERE id=?').get(iid);if(i.qty+1e-8<qty)fail('Insufficient stock: '+i.name,409);}
    const tax=Math.round((subtotal-discount)*taxRate/100),total=subtotal-discount+tax,points=customerId?Math.floor(total/10000):0;
    const oid=Number(db.prepare(`INSERT INTO orders(created_at,cashier_id,table_id,customer_id,type,status,payment,subtotal,discount,tax,total,cogs,points) VALUES(?,?,?,?,?,'pending',?,?,?,?,?,?,?)`).run(now(),user.id,tableId,customerId,type,payment,subtotal,discount,tax,total,Math.round(cogs),points).lastInsertRowid);
    for(const l of lines)db.prepare('INSERT INTO order_items(order_id,product_id,name,qty,price) VALUES(?,?,?,?,?)').run(oid,l.pid,l.name,l.qty,l.price);
    for(const [iid,qty] of usage){db.prepare('UPDATE inventory SET qty=MAX(0,ROUND(qty-?,6)) WHERE id=?').run(qty,iid);db.prepare('INSERT INTO stock_usage VALUES(?,?,?)').run(oid,iid,qty);}
    if(customerId)db.prepare('UPDATE customers SET points=points+? WHERE id=?').run(points,customerId);
    return ordersRows(db).find(o=>o.id===oid);
  });
}
export function transition(db,user,oid,status){
  return txn(db,()=>{
    const o=db.prepare('SELECT * FROM orders WHERE id=?').get(oid); if(!o)fail('Order not found.',404);
    const next={pending:'preparing',preparing:'ready',ready:'completed'};
    if(status==='cancelled'){
      if(user.role==='kitchen'||o.status!=='pending')fail('Only pending orders may be cancelled by admin or cashier.',409);
      for(const usage of db.prepare('SELECT * FROM stock_usage WHERE order_id=?').all(oid))db.prepare('UPDATE inventory SET qty=ROUND(qty+?,6) WHERE id=?').run(usage.qty,usage.item_id);
      if(o.customer_id)db.prepare('UPDATE customers SET points=MAX(0,points-?) WHERE id=?').run(o.points,o.customer_id);
    }else{
      if(next[o.status]!==status)fail('Invalid order transition.',409);
      if(user.role==='kitchen'&&status==='completed'||user.role==='cashier'&&status!=='completed')fail('Your role cannot perform this action.',403);
    }
    db.prepare('UPDATE orders SET status=? WHERE id=?').run(status,oid);return {ok:true};
  });
}
export function saveExpense(db,data){
  const desc=str(data.description,'Description',150),cat=str(data.category,'Category',60),amount=money(num(data.amount,'Amount',0.01,1e8));
  return {id:Number(db.prepare('INSERT INTO expenses(created_at,description,category,amount) VALUES(?,?,?,?)').run(now(),desc,cat,amount).lastInsertRowid)};
}
