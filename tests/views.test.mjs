import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { openDb, createUser, snapshot, createOrder, saveCustomer, saveExpense } from '../db.mjs';

const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').replace(/\nboot\(\);\s*$/,'\n');
function environment(){
 const nodes=new Map(),document={querySelector(sel){if(!nodes.has(sel))nodes.set(sel,{innerHTML:'',className:'',textContent:'',showModal(){this.open=true},close(){this.open=false}});return nodes.get(sel)},addEventListener(){},activeElement:null};
 const context=vm.createContext({document,console,setInterval(){},setTimeout(){},clearTimeout(){},Intl,Date,Map,Set,Number,String,Object,Math,JSON,Array});
 vm.runInContext(source,context);return context;
}
test('all administrator views render with initial and populated records',()=>{
 const db=openDb(':memory:');
 try{
  const user=createUser(db,{name:'Test <Owner>',username:'admin',password:'test-password'},'admin');
  const c=saveCustomer(db,{name:'Test <Customer>',phone:'0300'});
  createOrder(db,user,{type:'takeaway',customer_id:c.id,payment:'cash',items:[{product_id:1,qty:2}],tax_rate:10});
  saveExpense(db,{description:'Electric bill',category:'Utility',amount:30});
  const ctx=environment();ctx.state=JSON.parse(JSON.stringify(snapshot(db,user)));
  vm.runInContext('S=state',ctx);
  for(const [view,title] of [['dashboard','Overview'],['pos','Point of sale'],['orders','Orders'],['kitchen','Kitchen display'],['tables','Tables'],['menu','Menu management'],['inventory','Inventory'],['customers','Customers'],['expenses','Expenses'],['reports','Sales reports'],['staff','Staff accounts']]){
   const markup=vm.runInContext(view+'()',ctx);
   assert.ok(markup.includes(title),view);assert.ok(!markup.includes('undefined'),view);
  }
  const customerMarkup=vm.runInContext('customers()',ctx);assert.ok(customerMarkup.includes('Test &lt;Customer&gt;'));assert.ok(!customerMarkup.includes('Test <Customer>'));
  vm.runInContext('cart.set(1,2);checkout.tax_rate="10";checkout.discount="50"',ctx);
  const totals=vm.runInContext('cartTotals()',ctx);assert.equal(totals.total,71500);
  vm.runInContext('productEdit(1);inventoryEdit(1);inventoryAdjust(1);customerEdit(1);tableEdit(1);expenseAdd();staffAdd();staffPassword(1);receipt(1)',ctx);
 }finally{db.close();}
});
test('cashier and kitchen navigation restricts management views; auth renders',()=>{
 const db=openDb(':memory:');
 try{
  const admin=createUser(db,{name:'Admin',username:'admin',password:'test-password'},'admin');
  createOrder(db,admin,{type:'takeaway',payment:'cash',items:[{product_id:1,qty:1}]});
  const ctx=environment();
  for(const role of ['cashier','kitchen']){
   const user=createUser(db,{name:role,username:role,password:'test-password',role});
   ctx.state=JSON.parse(JSON.stringify(snapshot(db,user)));
   const markup=vm.runInContext('S=state;page=allowed[S.user.role][0];render();document.querySelector("#app").innerHTML',ctx);
   assert.ok(!markup.includes('data-page="staff"'));assert.ok(!markup.includes('data-page="inventory"'));
   assert.ok(markup.includes('data-page="'+(role==='cashier'?'pos':'kitchen')+'"'));
  }
  assert.ok(vm.runInContext('authView(true);document.querySelector("#app").innerHTML',ctx).includes('Create administrator'));
 }finally{db.close();}
});
