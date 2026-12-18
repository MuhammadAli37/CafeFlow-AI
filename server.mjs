import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { openDb, fail, id, createUser, verifyPassword, hashPassword, userPublic, snapshot, saveProduct, saveInventory, adjustInventory, saveCustomer, saveTable, reserveTable, createOrder, transition, saveExpense } from './db.mjs';

const ROOT=dirname(fileURLToPath(import.meta.url));
const SESSION_TTL=8*60*60*1000;
const staticFiles={'/':'index.html','/app.js':'app.js','/styles.css':'styles.css'};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json'};
function send(res,status,data,headers={}){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...headers});res.end(JSON.stringify(data));}
async function body(req){
  if(!String(req.headers['content-type']||'').startsWith('application/json'))fail('Send JSON data.',415);
  let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>400_000)fail('Request is too large.',413);chunks.push(chunk);}
  try{const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!b||typeof b!=='object'||Array.isArray(b))fail('Invalid JSON object.');return b;}catch(e){if(e.status)throw e;fail('Malformed JSON.');}
}
function cookie(req){return (req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('cafeflow='))?.slice(9);}
function sessionCookie(token){return 'cafeflow='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+Math.floor(SESSION_TTL/1000);}
function roles(user,...allowed){if(!allowed.includes(user.role))fail('You do not have permission for this operation.',403);}
export function createApp({dbPath=join(ROOT,'data','cafeflow.sqlite')}={}){
  const db=openDb(dbPath), sessions=new Map(), attempts=new Map();
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    try{
      const host=String(req.headers.host||'');if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host))fail('Only local hostnames are allowed.',403);
      const path=new URL(req.url,'http://localhost').pathname,method=req.method;
      if(!path.startsWith('/api/')){
        if(method!=='GET'||!staticFiles[path])return send(res,404,{error:'Not found.'});
        const file=staticFiles[path],ext=file.slice(file.lastIndexOf('.'));
        res.writeHead(200,{'Content-Type':types[ext],'Cache-Control':'no-cache'});res.end(readFileSync(join(ROOT,'public',file)));return;
      }
      if(!['GET','POST','PUT','PATCH'].includes(method))fail('Method not allowed.',405);
      if(method!=='GET'&&req.headers.origin&&req.headers.origin!==('http://'+req.headers.host))fail('Cross-origin request blocked.',403);
      const token=cookie(req),session=sessions.get(token);
      let user=null;
      if(session){
        if(session.expires>Date.now())user=db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(session.uid)||null;
        else sessions.delete(token);
      }
      if(path==='/api/auth'&&method==='GET')return send(res,200,{setup:!db.prepare('SELECT id FROM users LIMIT 1').get(),user:user?userPublic(user):null});
      if(path==='/api/setup'&&method==='POST'){
        const data=await body(req);if(db.prepare('SELECT id FROM users LIMIT 1').get())fail('Setup already completed.',409);
        const created=createUser(db,data,'admin'),t=randomBytes(32).toString('hex');sessions.set(t,{uid:created.id,expires:Date.now()+SESSION_TTL});
        return send(res,201,{user:created},{'Set-Cookie':sessionCookie(t)});
      }
      if(path==='/api/login'&&method==='POST'){
        const ip=req.socket.remoteAddress||'local',time=Date.now(),history=(attempts.get(ip)||[]).filter(t=>time-t<60_000);
        if(history.length>=8)fail('Too many login attempts. Wait one minute.',429);
        const data=await body(req);history.push(time);attempts.set(ip,history);
        const record=typeof data.username==='string'?db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE AND active=1').get(data.username.trim()):null;
        if(!record||!verifyPassword(data.password,record.password_hash))fail('Incorrect username or password.',401);
        attempts.delete(ip);
        const t=randomBytes(32).toString('hex');if(token)sessions.delete(token);sessions.set(t,{uid:record.id,expires:Date.now()+SESSION_TTL});
        return send(res,200,{user:userPublic(record)},{'Set-Cookie':sessionCookie(t)});
      }
      if(!user)fail('Sign in to continue.',401);
      if(path==='/api/logout'&&method==='POST'){sessions.delete(token);return send(res,200,{ok:true},{'Set-Cookie':'cafeflow=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'});}
      if(path==='/api/state'&&method==='GET')return send(res,200,snapshot(db,user));
      if(path==='/api/orders'&&method==='POST'){roles(user,'admin','cashier');const order=createOrder(db,user,await body(req));if(user.role==='cashier')delete order.cogs;return send(res,201,order);}
      let m;
      if((m=path.match(/^\/api\/orders\/(\d+)\/status$/))&&method==='PATCH')return send(res,200,transition(db,user,id(m[1]),(await body(req)).status));
      if(path==='/api/products'&&method==='POST'){roles(user,'admin');return send(res,201,saveProduct(db,await body(req)));}
      if((m=path.match(/^\/api\/products\/(\d+)$/))&&method==='PUT'){roles(user,'admin');return send(res,200,saveProduct(db,await body(req),id(m[1])));}
      if(path==='/api/inventory'&&method==='POST'){roles(user,'admin');return send(res,201,saveInventory(db,await body(req)));}
      if((m=path.match(/^\/api\/inventory\/(\d+)$/))&&method==='PUT'){roles(user,'admin');return send(res,200,saveInventory(db,await body(req),id(m[1])));}
      if((m=path.match(/^\/api\/inventory\/(\d+)\/adjust$/))&&method==='POST'){roles(user,'admin');return send(res,200,adjustInventory(db,id(m[1]),await body(req)));}
      if(path==='/api/customers'&&method==='POST'){roles(user,'admin','cashier');return send(res,201,saveCustomer(db,await body(req)));}
      if((m=path.match(/^\/api\/customers\/(\d+)$/))&&method==='PUT'){roles(user,'admin','cashier');return send(res,200,saveCustomer(db,await body(req),id(m[1])));}
      if(path==='/api/tables'&&method==='POST'){roles(user,'admin');return send(res,201,saveTable(db,await body(req)));}
      if((m=path.match(/^\/api\/tables\/(\d+)$/))&&method==='PUT'){roles(user,'admin');return send(res,200,saveTable(db,await body(req),id(m[1])));}
      if((m=path.match(/^\/api\/tables\/(\d+)\/reserve$/))&&method==='PATCH'){roles(user,'admin','cashier');const data=await body(req);if(typeof data.reserved!=='boolean')fail('Reservation must be boolean.');return send(res,200,reserveTable(db,id(m[1]),data.reserved));}
      if(path==='/api/expenses'&&method==='POST'){roles(user,'admin');return send(res,201,saveExpense(db,await body(req)));}
      if(path==='/api/staff'&&method==='POST'){roles(user,'admin');return send(res,201,createUser(db,await body(req)));}
      if((m=path.match(/^\/api\/staff\/(\d+)$/))&&method==='PATCH'){
        roles(user,'admin');const uid=id(m[1]),data=await body(req),old=db.prepare('SELECT * FROM users WHERE id=?').get(uid);
        if(!old)fail('Staff member not found.',404);
        if(data.active!==undefined&&typeof data.active!=='boolean')fail('Invalid account status.');
        const active=data.active===undefined?old.active:Number(data.active);
        if(uid===user.id&&!active)fail('You cannot deactivate your own account.');
        if(old.role==='admin'&&!active&&db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND id!=?").get(uid).n===0)fail('Keep at least one active administrator.');
        const hash=data.password?hashPassword(data.password):old.password_hash;
        db.prepare('UPDATE users SET active=?,password_hash=? WHERE id=?').run(active,hash,uid);
        for(const [t,s] of sessions)if(s.uid===uid&&(!active||data.password))sessions.delete(t);
        return send(res,200,{ok:true});
      }
      fail('Not found.',404);
    }catch(e){if(!e.status)console.error(e);if(!res.headersSent)send(res,e.status||500,{error:e.status?e.message:'Unexpected server error.'});else res.end();}
  });
  server.on('close',()=>db.close());
  return {server,db};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.PORT||8787);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid PORT');
  const {server}=createApp();
  server.listen(port,'127.0.0.1',()=>console.log('CafeFlow is running at http://127.0.0.1:'+port+'\nPress Ctrl+C to stop.'));
}
