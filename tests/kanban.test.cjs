const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const js = fs.readFileSync(require.resolve('../app.js'), 'utf8');

function simulador() {
  const store = {colunas:{lista:[{id:'c0'}, {id:'c1'}]}, pedidos:{lista:[]}};
  const db = {
    collection: () => ({doc:k => k}),
    async runTransaction(fn) {
      const writes = {};
      const result = await fn({
        get: k => ({exists:!!store[k], data:()=>structuredClone(store[k])}),
        set: (k,data) => { writes[k] = data; }
      });
      Object.assign(store,writes);
      return result;
    }
  };
  const ctx = {store, fbDB:db, structuredClone, queueMicrotask, auth:{currentUser:{}},
    document:{getElementById:()=>({})}, atualizarTelaAtual(){}, alert(){ctx.erro=true;}};
  vm.runInNewContext(js.slice(js.indexOf('const K ='), js.indexOf('function encerrarSessao')) + `
    const uid = () => Math.random().toString(36);
    sessao = {pronta:true, alteracoes:new Map(), recebidos:{}};
    Object.assign(this, {DB, MEM, recuperarColunas, getCols});
  `,ctx);
  return ctx;
}

test('recupera IDs distintos e preserva nomes e exclusões após novo acesso',async()=>{
  const s = simulador();
  s.store.pedidos.lista = [{colId:'a'},{colId:'a'},{colId:'b'}];
  await s.recuperarColunas();
  const cols = s.store.colunas.lista;
  assert.equal(cols.length,5);
  assert.equal(cols[2].id,'a');
  assert.equal(cols[3].id,'b');
  assert.equal(cols[4].nome,'Coluna 3');
  cols[2].nome='Arte';
  cols.pop();
  await s.recuperarColunas();
  assert.equal(s.store.colunas.lista.length,4);
  assert.equal(s.store.colunas.lista[2].nome,'Arte');
});

test('exibe todos os grupos sem gravar durante a renderização',()=>{
  const s = simulador();
  s.MEM.pedidos = ['a','b','c','d'].map(colId=>({colId}));
  assert.equal(s.getCols().length,6);
  assert.equal(s.MEM.colunas.length,0);
});

const esperar = () => new Promise(resolve=>setImmediate(resolve));
test('preserva pedidos de dois aparelhos',async()=>{
  const s = simulador();
  s.store.pedidos.lista.push({id:'outro'});
  s.DB.set('pedidos',[{id:'local'}]);
  await esperar();
  assert.equal(s.store.pedidos.lista.length,2);
});

test('rejeita exclusão se a coluna recebeu um pedido em outro aparelho',async()=>{
  const s = simulador();
  s.MEM.colunas = structuredClone(s.store.colunas.lista);
  s.store.pedidos.lista.push({id:'novo',colId:'c1'});
  s.DB.set('colunas',[{id:'c0'}]);
  await esperar();
  assert.ok(s.erro);
  assert.equal(s.store.colunas.lista.length,2);
});

test('conflito no mesmo pedido também impede uma venda parcial',async()=>{
  const s = simulador();
  s.MEM.pedidos = [{id:'p',valor:10}];
  s.store.pedidos.lista = [{id:'p',valor:20}];
  s.DB.set('vendas',[{id:'v'}]);
  s.DB.set('pedidos',[{id:'p',valor:30}]);
  await esperar();
  assert.ok(s.erro);
  assert.equal(s.store.pedidos.lista[0].valor,20);
  assert.equal(s.store.vendas,undefined);
});

test('quadro com 12 + 4 cartões exibe também os 11 pedidos de colunas ausentes',async()=>{
  const s = simulador();
  const pedidos = Array.from({length:27},(_,i)=>({
    id:String(i), colId:i<12?'c0':i<16?'c1':'antiga'+(i%3), pago:false, valor:10
  }));
  s.store.pedidos.lista = pedidos;
  await s.recuperarColunas();
  s.MEM.colunas = s.store.colunas.lista;
  s.MEM.pedidos = pedidos;
  const cols = s.getCols();
  assert.equal(cols.length,5);
  assert.equal(cols.flatMap(c=>pedidos.filter(p=>p.colId===c.id)).length,27);
  assert.equal(s.store.pedidos.lista,pedidos);
});
