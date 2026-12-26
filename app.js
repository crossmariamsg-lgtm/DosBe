{
// ===== Estado y utilidades =====
const APP_VERSION = '202612260955';
const COLS = ['products','clients','orders','entries','payments','adjustments','commissionPayments','meta'];
const S = {}; COLS.forEach(c => S[c] = {}); let SUMMARY = {};
const loaded = new Set();
let PROFILE = null; const dl = true;
const SELLERS_DEFAULT = [{id:'candela',name:'Candela',percent:0},{id:'pedro',name:'Pedro',percent:0},{id:'ventas',name:'Ventas',percent:5}];
const TZ = 'America/Argentina/Buenos_Aires';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = c => '$ ' + ((c||0)/100).toLocaleString('es-AR',{minimumFractionDigits:0,maximumFractionDigits:2});
const toCents = v => { let t = String(v ?? '').trim().replace(/[$\s]/g,''); if(!t) return 0;
  if(t.includes(',')) t = t.replace(/\./g,'').replace(',','.');            // 1.050,50 -> 1050.50
  else if(/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g,'');        // 1.050 / 12.500 -> miles
  const n = parseFloat(t); return isFinite(n) ? Math.round(n*100) : 0; };
const fmtD = iso => iso ? new Date(iso).toLocaleDateString('es-AR',{timeZone:TZ,day:'2-digit',month:'2-digit',year:'2-digit'}) : '';
const fmtDT = iso => iso ? new Date(iso).toLocaleString('es-AR',{timeZone:TZ,day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : '';
const arDay = iso => new Date(iso).toLocaleDateString('en-CA',{timeZone:TZ}); // YYYY-MM-DD
const todayAR = () => arDay(new Date().toISOString());
const daysSince = iso => Math.round((Date.parse(todayAR()) - Date.parse(arDay(iso))) / 864e5);
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const num = n => String(n||0).padStart(8,'0');
const ROLE_NAMES = {dueno:'Dueña', admin:'Administrador', vendedor:'Vendedor'};
const me = () => ({id: PROFILE.username, name: PROFILE.name, role: PROFILE.role, admin: ['dueno','admin'].includes(PROFILE.role), owner: PROFILE.role==='dueno', seller: PROFILE.seller_id});
const isAdmin = () => me().admin;
const settings = () => S.meta.settings || {};
const sellers = () => settings().sellers || SELLERS_DEFAULT;
const sellerName = id => (sellers().find(s => s.id === id) || {}).name || (id ? id : 'Sin asignar');
const products = (all) => Object.values(S.products).filter(p => all || !p.deletedAt).sort((a,b) => a.name.localeCompare(b.name,'es'));
const clients = () => Object.values(S.clients).sort((a,b) => a.name.localeCompare(b.name,'es'));
const orders = () => Object.values(S.orders).sort((a,b) => (b.date||'').localeCompare(a.date||''));
const brand = p => p.name.split(/\s+[·-]\s+|\s+/)[0];
const normTax = t => String(t||'').replace(/\D/g,'');

function status(msg, ms=2600){ const el=$('#status'); el.textContent=msg; el.style.display='block'; clearTimeout(status.t); if(ms) status.t=setTimeout(()=>el.style.display='none',ms); }

async function put(col, id, data){ data = {...data, id}; await DB.upsert(col, [{id, data}]); S[col][id] = data; rerender(); }
async function upd(col, id, data){ const merged = {...(S[col][id]||{}), ...data, id}; await DB.update(col, id, merged); S[col][id] = merged; rerender(); }

// ===== Cuenta corriente (FIFO) =====
function account(clientId){
  if(!isAdmin()){ const x = SUMMARY[clientId] || {}; const unpaid = Array.from({length:x.unpaid||0}, () => ({days:x.max_days||0}));
    return {items:[], unpaid, total:x.total||0, paid:x.paid||0, balance:x.balance||0, credit:Math.max(0,(x.paid||0)-(x.total||0)), blocked:(x.unpaid||0)>=3, late:(x.max_days||0)>20 ? [{days:x.max_days, o:{number:''}}] : []}; }
  const rem = Object.values(S.orders).filter(o => o.client === clientId && o.status === 'Confirmado').sort((a,b) => (a.confirmed||'').localeCompare(b.confirmed||''));
  const pays = Object.values(S.payments).filter(p => p.client === clientId && p.status !== 'Anulado');
  const paid = pays.reduce((s,p) => s + p.amount, 0);
  let left = paid; const items = rem.map(o => { const ap = Math.min(left, o.total); left -= ap; return {o, paid:ap, due:o.total-ap, days:daysSince(o.confirmed)}; });
  const total = rem.reduce((s,o) => s + o.total, 0);
  const unpaid = items.filter(i => i.due > 0);
  return {items, unpaid, total, paid, balance: total - paid, credit: Math.max(0, paid - total), blocked: unpaid.length >= 3, late: unpaid.filter(i => i.days > 20)};
}

// ===== Comisiones =====
function weekStart(iso){ const d = new Date(arDay(iso)+'T12:00:00Z'); const wd = (d.getUTCDay()+6)%7; d.setUTCDate(d.getUTCDate()-wd); return d.toISOString().slice(0,10); }
function commissionOf(o){ const c = o.commissionSnapshot; if(!c || o.status !== 'Confirmado') return 0; return Math.round(o.total * (c.basisPoints||0) / 10000); }
function commissionPaidByOrder(){ const m = {}; Object.values(S.commissionPayments).forEach(p => (p.allocations||[]).forEach(a => m[a.orderId] = (m[a.orderId]||0) + a.amount)); return m; }

// ===== Navegación y render =====
const views = {resumen, pedidos, stock, clientes, cuentas, comisiones, ajustes, usuarios, oficina};
let view = 'resumen', renderQ = null;
function route(){ if(!PROFILE) return; const h = location.hash.slice(1); view = views[h] && allowed(h) ? h : (isAdmin() ? 'resumen' : 'pedidos'); document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#'+view)); views[view](true); }
function rerender(){ if(renderQ || !PROFILE) return; renderQ = requestAnimationFrame(() => { renderQ = null; views[view](false); }); }
const allowed = v => isAdmin() ? (!['usuarios','oficina'].includes(v) || me().owner) : ['pedidos','stock','clientes'].includes(v);
addEventListener('hashchange', route);


// Each view: if full=true draws toolbar + body, else only refreshes body (#body)
function shell(title, bar, full){ if(full){ $('#main').innerHTML = `<h1>${title}</h1>${bar?`<div class="bar">${bar}</div>`:''}<div id="body"></div>`; } return $('#body'); }

// ---------- RESUMEN ----------
function resumen(full){
  const b = shell('Resumen del negocio', '', full);
  const month = todayAR().slice(0,7);
  const conf = Object.values(S.orders).filter(o => o.status==='Confirmado');
  const monthSales = conf.filter(o => arDay(o.confirmed).startsWith(month)).reduce((s,o)=>s+o.total,0);
  const weekS = weekStart(now()); const weekSales = conf.filter(o => weekStart(o.confirmed)===weekS).reduce((s,o)=>s+o.total,0);
  const accs = clients().map(c => ({c, a:account(c.id)}));
  const debt = accs.reduce((s,x)=>s+Math.max(0,x.a.balance),0);
  const blocked = accs.filter(x=>x.a.blocked), late = accs.filter(x=>x.a.late.length);
  const pend = Object.values(S.orders).filter(o=>o.status==='Pendiente');
  const low = products().filter(p => p.stock <= (p.min||0));
  b.innerHTML = `<div class="kpis">
   <div class="kpi hi"><b>${money(monthSales)}</b><span>Ventas confirmadas del mes</span></div>
   <div class="kpi"><b>${money(weekSales)}</b><span>Ventas de esta semana</span></div>
   <div class="kpi"><b>${money(debt)}</b><span>A cobrar en cuentas corrientes</span></div>
   <div class="kpi"><b>${pend.length}</b><span>Pedidos pendientes</span></div>
   <div class="kpi"><b class="${blocked.length?'red':''}">${blocked.length}</b><span>Clientes bloqueados</span></div>
   <div class="kpi"><b>${low.length}</b><span>Artículos en o bajo mínimo</span></div></div>
  ${pend.length?`<h2>Pedidos pendientes de confirmar</h2><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Cliente</th><th>Vendedor</th><th class="n">Total</th><th></th></tr></thead><tbody>${pend.map(o=>`<tr><td>${fmtDT(o.date)}</td><td>${esc(o.customer?.name)}</td><td>${esc(sellerName(o.sellerId))}</td><td class="n">${money(o.total)}</td><td><button class="s" data-open="${esc(o.id)}">Abrir</button></td></tr>`).join('')}</tbody></table></div>`:''}
  ${late.length?`<h2>Remitos impagos con más de 20 días</h2><div class="scroll"><table class="stack"><thead><tr><th>Cliente</th><th>Remitos</th><th class="n">Más viejo</th><th class="n">Saldo</th></tr></thead><tbody>${late.sort((x,y)=>y.a.balance-x.a.balance).map(x=>`<tr><td><a href="#cuentas" data-acc="${esc(x.c.id)}">${esc(x.c.name)}</a> ${x.a.blocked?'<span class="tag red">Bloqueado</span>':''}</td><td>${x.a.late.map(i=>'N° '+i.o.number).join(', ')}</td><td class="n">${Math.max(...x.a.late.map(i=>i.days))} días</td><td class="n">${money(x.a.balance)}</td></tr>`).join('')}</tbody></table></div>`:''}
  ${low.length?`<h2>Stock en o bajo el mínimo</h2><div class="scroll"><table class="stack"><thead><tr><th>Código</th><th>Artículo</th><th class="n">Stock</th><th class="n">Mínimo</th></tr></thead><tbody>${low.map(p=>`<tr><td>${esc(p.code)}</td><td>${esc(p.name)}</td><td class="n ${p.stock<=0?'red':''}">${p.stock}</td><td class="n">${p.min||0}</td></tr>`).join('')}</tbody></table></div>`:''}`;
  b.querySelectorAll('[data-open]').forEach(x => x.onclick = () => orderDetail(x.dataset.open));
  b.querySelectorAll('[data-acc]').forEach(x => x.onclick = e => { e.preventDefault(); accountDetail(x.dataset.acc); });
}

// ---------- PEDIDOS ----------
function pedidos(full){
  const b = shell('Pedidos y remitos', `<input id="q" type="search" placeholder="Buscar cliente o N° de remito"><select id="fs"><option value="">Todos los estados</option><option>Pendiente</option><option>Confirmado</option><option>Anulado</option><option>Cancelado</option></select><select id="fv"><option value="">Todos los vendedores</option>${sellers().map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select><button class="p" id="new">Nuevo pedido</button>`, full);
  if(full){ ['q','fs','fv'].forEach(i => $('#'+i).addEventListener('input', () => pedidos(false))); $('#new').onclick = () => orderEditor(); }
  const q = ($('#q').value||'').toLowerCase(), fs = $('#fs').value, fv = $('#fv').value;
  let list = orders().filter(o => (!fs || o.status===fs) && (!fv || o.sellerId===fv) && (!q || (o.customer?.name||'').toLowerCase().includes(q) || String(o.number||'').includes(q.replace(/^0+/,''))));
  if(!isAdmin()) list = list.filter(o => o.sellerId === me().seller || o.createdBy === me().id);
  const shown = list.slice(0,200);
  b.innerHTML = list.length ? `<p class="mut">${list.length} pedidos${list.length>200?' · se muestran los 200 más recientes':''}</p><div class="scroll"><table class="stack"><thead><tr><th>N°</th><th>Fecha</th><th>Cliente</th><th>Vendedor</th><th>Estado</th><th class="n">Total</th><th></th></tr></thead><tbody>${shown.map(o=>`<tr><td>${o.number?num(o.number):'—'}</td><td>${fmtD(o.date)}</td><td>${esc(o.customer?.name)}${o.source==='web'?' <span class="tag">Web</span>':''}</td><td>${esc(sellerName(o.sellerId))}</td><td>${stTag(o.status)}${o.partial?' <span class="tag">Parcial</span>':''}</td><td class="n">${money(o.total)}</td><td><button class="s" data-open="${esc(o.id)}">Ver</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No hay pedidos con esos filtros.</div>';
  b.querySelectorAll('[data-open]').forEach(x => x.onclick = () => orderDetail(x.dataset.open));
}
const stTag = s => `<span class="tag ${s==='Confirmado'?'grn':s==='Pendiente'?'or':s==='Anulado'?'red':''}">${esc(s)}</span>`;

function linesTable(lines, showDisc){
  return `<div class="scroll"><table class="stack"><thead><tr><th>Código</th><th>Artículo</th><th class="n">Cant.</th><th class="n">Precio</th>${showDisc?'<th class="n">Desc.</th>':''}<th class="n">Subtotal</th></tr></thead><tbody>${lines.map(l=>`<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td class="n">${l.qty}</td><td class="n">${money(l.listPrice??l.price)}</td>${showDisc?`<td class="n">${l.discount?money(l.discount.amount):''}</td>`:''}<td class="n">${money(l.finalTotal??l.qty*l.price)}</td></tr>`).join('')}</tbody></table></div>`;
}

function orderDetail(id){
  const o = S.orders[id]; if(!o) return;
  const disc = !!o.discounts;
  const acts = [];
  if(o.status==='Pendiente'){ acts.push('<button id="ed">Editar</button>'); acts.push('<button class="d" id="cn">Cancelar pedido</button>'); if(isAdmin()) acts.push('<button class="p" id="cf">Confirmar y generar remito</button>'); }
  if(o.status==='Confirmado'){ acts.push('<button class="p" id="rm">Ver remito</button>'); if(isAdmin()) acts.push('<button class="d" id="an" style="margin-inline-end:auto">Anular remito</button>'); }
  openModal(`<h3>${o.number?'Remito N° '+num(o.number):'Pedido'} · ${esc(o.customer?.name)}</h3>
   <div class="row" style="margin-bottom:10px">${stTag(o.status)} <span class="mut">${fmtDT(o.date)} · Vendedor: ${esc(sellerName(o.sellerId))}${o.confirmed?' · Confirmado '+fmtDT(o.confirmed):''}</span></div>
   ${o.status==='Anulado'?`<div class="warn r">Anulado ${fmtDT(o.voidedAt)} por ${esc(o.voidedBy)}: ${esc(o.voidReason)}</div>`:''}
   ${o.note?`<p><b>Nota:</b> ${esc(o.note)}</p>`:''}
   ${linesTable(o.lines, disc)}
   ${o.shortfalls?.length?`<div class="warn">Faltantes sin cargo: ${o.shortfalls.map(s=>esc(s.name)+' ('+((s.requested||s.qty)-(o.lines.find(l=>l.product===s.product)?.qty||0))+')').join(', ')}</div>`:''}
   ${o.status==='Pendiente' && hasDraft(o.discountDraft)?`<div class="warn">Descuento previsto${o.discountDraft.reason?' · motivo: '+esc(o.discountDraft.reason):''}. Se aplica al confirmar.</div>`:''}
   ${disc?`<p class="mut" style="text-align:end">Subtotal ${money(o.subtotal)}${o.lineDiscountTotal?' · Desc. por artículo −'+money(o.lineDiscountTotal):''}${o.generalDiscount?.amount?' · Desc. general −'+money(o.generalDiscount.amount)+(o.generalDiscount.type==='percent'?' ('+o.generalDiscount.value+' %)':''):''}${o.discounts?.lines?.[0]?.reason||o.generalDiscount?.reason?' · Motivo: '+esc(o.discounts?.lines?.[0]?.reason||o.generalDiscount?.reason):''}</p>`:''}
   <p style="text-align:end;font-size:22px;font-weight:800">Total ${money(o.total)}</p>
   <div class="acts">${acts.join('')}<button id="cl">Cerrar</button></div>`);
  $('#cl').onclick = closeModal;
  if($('#ed')) $('#ed').onclick = () => orderEditor(o.id);
  if($('#cf')) $('#cf').onclick = () => confirmOrder(o.id);
  if($('#rm')) $('#rm').onclick = () => remito(o.id);
  if($('#cn')) $('#cn').onclick = async () => { if(!await ask('¿Cancelar este pedido pendiente? No mueve stock.')) return; await upd('orders', o.id, {status:'Cancelado', cancelledAt:now(), cancelledBy:me().id}); status('Pedido cancelado'); closeModal(); };
  if($('#an')) $('#an').onclick = () => voidOrder(o.id);
}

// Descuento previsto en un pedido pendiente (misma regla que al confirmar: % o $ por línea, y general sobre el neto)
function draftCalc(lines, dr){ let sub=0, ld=0; const per = lines.map(l => { const st = l.qty*l.price; const d = dr?.lines?.[l.product]; let amt = 0;
    if(d && d.value>0) amt = d.type==='percent' ? Math.round(st*d.value/100) : Math.round(d.value*100); amt = Math.min(amt, st); sub+=st; ld+=amt; return {st, amt}; });
  const g = dr?.general; let gd = 0; if(g && g.value>0) gd = g.type==='percent' ? Math.round((sub-ld)*g.value/100) : Math.round(g.value*100); gd = Math.min(gd, sub-ld);
  return {per, sub, ld, gd, total: sub-ld-gd}; }
const hasDraft = dr => !!dr && ((dr.general?.value>0) || Object.values(dr.lines||{}).some(d=>d.value>0));

// Editor de pedido (nuevo o pendiente)
function orderEditor(id){
  const o = id ? S.orders[id] : null;
  let lines = o ? o.lines.map(l => ({product:l.product, qty:l.qty})) : [];
  const dr0 = o?.discountDraft || null; const dl = {...(dr0?.lines||{})}; const canDisc = isAdmin();
  openModal(`<h3>${o?'Editar pedido':'Nuevo pedido'}</h3>
   <div class="grid"><label>Cliente<input id="oc" list="cl-list" placeholder="Nombre, razón social o CUIT" value="${o?esc(o.customer?.name):''}"></label>
   <label>Vendedor<select id="os" ${isAdmin()?'':'disabled'}>${sellers().map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select></label></div>
   <datalist id="cl-list">${clients().map(c=>`<option value="${esc(c.name)}">${esc(c.tax)}</option>`).join('')}</datalist>
   <div id="cinfo"></div>
   <label style="margin-top:12px">Agregar artículo<input id="op" list="pr-list" placeholder="Buscar por nombre o código"></label>
   <datalist id="pr-list">${products().map(p=>`<option value="${esc(p.code+' | '+p.name)}">Stock ${p.stock}</option>`).join('')}</datalist>
   <div id="ol" style="margin-top:10px"></div>
   ${canDisc ? `<div class="grid" style="margin-top:12px"><label>Descuento general<span class="row"><select id="egt" style="width:auto"><option value="percent" ${dr0?.general?.type==='fixed'?'':'selected'}>%</option><option value="fixed" ${dr0?.general?.type==='fixed'?'selected':''}>$</option></select><input id="egv" type="number" min="0" step="any" style="flex:1" value="${dr0?.general?.value||''}"></span></label><label>Motivo del descuento<input id="egr" value="${esc(dr0?.reason||'')}" placeholder="Obligatorio si hay descuento"></label></div><p class="mut">El descuento queda previsto en el pedido y se aplica al confirmar (ahí se puede revisar). Por línea: % o monto total de la línea.</p>`
     : (hasDraft(dr0) ? `<div class="warn">Este pedido tiene un descuento previsto por ${esc(dr0.by||'la administración')}${dr0.reason?' · motivo: '+esc(dr0.reason):''}.</div>` : '')}
   <p id="otot" style="text-align:end;font-weight:800"></p>
   <label style="margin-top:12px">Nota<input id="on" value="${o?esc(o.note):''}"></label>
   <div class="warn">Los pedidos pendientes no reservan stock. El stock se descuenta al confirmar.</div>
   <div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar pedido</button></div>`);
  const findClient = () => { const v = $('#oc').value.trim().toLowerCase(); const t = normTax(v); return clients().find(c => c.name.toLowerCase()===v || (t.length>=8 && normTax(c.tax)===t)); };
  const showC = () => { const c = findClient(); if(!c){ $('#cinfo').innerHTML = $('#oc').value ? '<p class="red">Cliente no encontrado. Crealo primero en Clientes.</p>' : ''; return; }
    if(!o || o.client!==c.id) $('#os').value = c.sellerId || me().seller; else $('#os').value = o.sellerId || c.sellerId || me().seller;
    const a = account(c.id); $('#cinfo').innerHTML = `<p class="mut">${esc(c.address)} · CUIT ${esc(c.tax)||'—'} · Saldo ${money(a.balance)}</p>${a.blocked?`<div class="warn r">Cliente bloqueado: ${a.unpaid.length} remitos sin saldar. Se puede cargar el pedido, pero no confirmarlo hasta que pague.</div>`:''}${!c.sellerId?'<div class="warn">Sin vendedor habitual asignado.</div>':''}`; };
  $('#oc').addEventListener('change', showC); if(o) showC(); else $('#os').value = me().seller;
  const draft = () => ({lines: Object.fromEntries(Object.entries(dl).filter(([k,d])=>d.value>0 && lines.some(l=>l.product===k))),
    general: canDisc ? {type:$('#egt').value, value:parseFloat($('#egv').value)||0} : dr0?.general, reason: canDisc ? $('#egr').value.trim() : dr0?.reason});
  const priced = () => lines.map(l => ({...l, price:S.products[l.product]?.price||0}));
  const totals = () => { const k = draftCalc(priced(), draft());
    k.per.forEach((x,i) => { const c = $(`[data-st="${i}"]`); if(c) c.textContent = money(x.st - x.amt); });
    $('#otot').textContent = lines.length ? (k.ld+k.gd ? `Subtotal ${money(k.sub)} · Descuentos −${money(k.ld+k.gd)} · Total estimado ${money(k.total)}` : `Total estimado ${money(k.total)}`) : ''; };
  const drawLines = () => {
    $('#ol').innerHTML = lines.length ? `<div class="scroll"><table><thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Cant.</th>${canDisc?'<th>Descuento</th>':''}<th class="n">Subtotal</th><th></th></tr></thead><tbody>${lines.map((l,i)=>{const p=S.products[l.product]||{}, d=dl[l.product]||{type:'percent',value:''};return `<tr><td>${esc(p.name)}<br><span class="mut">${money(p.price)}</span></td><td class="n ${p.stock<l.qty?'red':''}">${p.stock??'—'}</td><td class="n"><input type="number" min="1" step="1" value="${l.qty}" data-q="${i}" style="width:84px"></td>${canDisc?`<td><span class="row" style="flex-wrap:nowrap"><select data-dt="${i}" style="width:62px;padding:8px 4px"><option value="percent" ${d.type==='fixed'?'':'selected'}>%</option><option value="fixed" ${d.type==='fixed'?'selected':''}>$</option></select><input type="number" min="0" step="any" value="${d.value||''}" data-dv="${i}" style="width:84px"></span></td>`:''}<td class="n" data-st="${i}"></td><td><button class="s" data-rm="${i}" aria-label="Quitar">✕</button></td></tr>`}).join('')}</tbody></table></div>` : '<p class="mut">Todavía no agregaste artículos.</p>';
    $('#ol').querySelectorAll('[data-q]').forEach(x => x.oninput = () => { const l = lines[+x.dataset.q]; l.qty = Math.max(1, parseInt(x.value)||1); const p = S.products[l.product]||{}; x.closest('tr').children[1].classList.toggle('red', (p.stock??0) < l.qty); totals(); });
    $('#ol').querySelectorAll('[data-dt]').forEach(x => x.onchange = () => { const pid = lines[+x.dataset.dt].product; dl[pid] = {...(dl[pid]||{value:0}), type:x.value}; totals(); });
    $('#ol').querySelectorAll('[data-dv]').forEach(x => x.oninput = () => { const i = +x.dataset.dv, pid = lines[i].product; dl[pid] = {type: $(`[data-dt="${i}"]`).value, value: parseFloat(x.value)||0}; totals(); });
    totals();
    $('#ol').querySelectorAll('[data-rm]').forEach(x => x.onclick = () => { lines.splice(+x.dataset.rm,1); drawLines(); }); };
  $('#op').addEventListener('change', () => { const code = $('#op').value.split(' | ')[0].trim().toLowerCase(); const p = products().find(p => p.code.toLowerCase()===code) || products().find(p=>p.name.toLowerCase().includes($('#op').value.toLowerCase())); if(p){ const ex = lines.find(l=>l.product===p.id); if(ex) ex.qty++; else lines.push({product:p.id, qty:1}); } $('#op').value=''; drawLines(); $('#op').focus(); });
  drawLines(); if(canDisc){ $('#egv').oninput = totals; $('#egt').onchange = totals; }
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => {
    const c = findClient(); if(!c) return status('Elegí un cliente existente');
    if(!lines.length) return status('Agregá al menos un artículo');
    const L = lines.map(l => { const p = S.products[l.product]; return {product:p.id, code:p.code, name:p.name, unit:p.unit, qty:l.qty, price:p.price}; });
    const dr = draft(); const withDisc = hasDraft(dr);
    if(withDisc && canDisc && !dr.reason) return status('Escribí el motivo del descuento');
    const total = draftCalc(L, withDisc ? dr : null).total;
    const sellerId = isAdmin() ? $('#os').value : (c.sellerId || me().seller);
    const data = {...(o||{}), id: o?o.id:uid(), date: o?o.date:now(), client:c.id, sellerId, customer:{...c}, issuer:{name:settings().name, address:settings().address, tax:settings().tax}, lines:L, status:'Pendiente', note:$('#on').value.trim(), total};
    if(withDisc){ data.discountDraft = canDisc ? {...dr, by: me().id, at: now()} : dr0; } else delete data.discountDraft;
    if(!o) data.createdBy = me().id; else { data.edits = [...(o.edits||[]), {date:now(), by:me().id, lines:o.lines}]; data.modified = now(); }
    $('#sv').disabled = true;
    try { await put('orders', data.id, data); status('Pedido guardado'); closeModal(); } catch(e){ status('No se pudo guardar: '+(e.message||e.code)); $('#sv').disabled=false; }
  };
}

// Confirmación con stock, entrega parcial y descuentos
function confirmOrder(id){
  const o = S.orders[id]; const c = S.clients[o.client];
  const a = account(o.client);
  const dr = o.discountDraft; const rows = o.lines.map(l => { const p = S.products[l.product], d = dr?.lines?.[l.product]; return {...l, stock:p?p.stock:0, deliver:Math.max(0,Math.min(l.qty, p?p.stock:0)), dt:d?.type||'percent', dv:d?.value?String(d.value):''}; });
  const promos = me().owner ? OF.approved.filter(p => (p.data.descuento.clientes||[]).includes(o.client)) : []; let usedPromo = null;
  const blockers = [];
  if(a.blocked) blockers.push(`Cliente bloqueado: tiene ${a.unpaid.length} remitos confirmados sin saldar.`);
  if(!c?.sellerId && !o.sellerId) blockers.push('El cliente no tiene vendedor habitual asignado.');
  openModal(`<h3>Confirmar pedido · ${esc(o.customer?.name)}</h3>
   ${blockers.map(x=>`<div class="warn r">${esc(x)}</div>`).join('')}
   ${hasDraft(o.discountDraft)?`<div class="warn">Descuento previsto al cargar el pedido (${esc(o.discountDraft.by||'')}). Ya está completado abajo: revisalo antes de confirmar.</div>`:''}
   <p class="mut">Ajustá lo que se entrega. Lo que falta queda como faltante sin cargo. Descuento por línea: % o monto total de la línea.</p>
   <div class="scroll"><table><thead><tr><th>Artículo</th><th class="n">Pedido</th><th class="n">Stock</th><th class="n">Entrega</th><th>Descuento</th><th class="n">Subtotal</th></tr></thead><tbody id="cr"></tbody></table></div>
   <div class="grid" style="margin-top:12px"><label>Descuento general<span class="row"><select id="gt" style="width:auto"><option value="percent">%</option><option value="fixed">$</option></select><input id="gv" type="number" min="0" step="any" style="flex:1"></span></label><label>Motivo del descuento<input id="gr" placeholder="Obligatorio si hay descuento"></label></div>
   ${promos.map(p=>`<div class="warn">Promo aprobada en la Oficina: <b>${esc(p.data.titulo)}</b> · ${p.data.descuento.valor} % ${p.data.descuento.tipo==='linea'?'por línea':'total'} <button class="s" data-promo="${p.id}">Usar promo aprobada</button></div>`).join('')}
   <p id="ct" style="text-align:end;font-size:22px;font-weight:800"></p>
   <div class="acts"><button id="cx">Volver</button><button class="p" id="ok" ${blockers.length?'disabled':''}>Confirmar y descontar stock</button></div>`);
  const calc = () => { let sub=0, ld=0; const out = rows.filter(r=>r.deliver>0).map(r => { const st = r.deliver*r.price; let amt = 0; const v = parseFloat(r.dv)||0; if(v>0) amt = r.dt==='percent' ? Math.round(st*v/100) : Math.round(v*100); amt = Math.min(amt, st); sub+=st; ld+=amt; return {r, st, amt}; });
    const gv = parseFloat($('#gv').value)||0; let gd = 0; if(gv>0) gd = $('#gt').value==='percent' ? Math.round((sub-ld)*gv/100) : Math.round(gv*100); gd = Math.min(gd, sub-ld);
    const capped = rows.some(r=>{ const v=parseFloat(r.dv)||0; return r.deliver>0 && v>0 && (r.dt==='percent'? v>100 : v*100 > r.deliver*r.price); }) || (gv>0 && ($('#gt').value==='percent'? gv>100 : gv*100 > sub-ld));
    return {out, sub, ld, gd, total: sub-ld-gd, capped}; };
  const draw = () => { $('#cr').innerHTML = rows.map((r,i)=>`<tr><td>${esc(r.name)}<br><span class="mut">${money(r.price)}</span></td><td class="n">${r.qty}</td><td class="n ${r.stock<r.qty?'red':''}">${r.stock}</td><td class="n"><input type="number" min="0" max="${Math.max(0,r.stock)}" value="${r.deliver}" data-d="${i}" style="width:80px"></td><td><span class="row" style="flex-wrap:nowrap"><select data-t="${i}" style="width:62px;padding:8px 4px">${['percent','fixed'].map(t=>`<option value="${t}" ${r.dt===t?'selected':''}>${t==='percent'?'%':'$'}</option>`).join('')}</select><input type="number" min="0" step="any" value="${esc(r.dv)}" data-v="${i}" style="width:84px"></span></td><td class="n" data-s="${i}"></td></tr>`).join('');
    $('#cr').querySelectorAll('[data-d]').forEach(x=>x.oninput=()=>{const r=rows[+x.dataset.d]; r.deliver=Math.max(0,Math.min(parseInt(x.value)||0,Math.max(0,r.stock))); tot();});
    $('#cr').querySelectorAll('[data-t]').forEach(x=>x.onchange=()=>{rows[+x.dataset.t].dt=x.value; tot();});
    $('#cr').querySelectorAll('[data-v]').forEach(x=>x.oninput=()=>{rows[+x.dataset.v].dv=x.value; tot();}); tot(); };
  const tot = () => { const k = calc(); rows.forEach((r,i)=>{ const e = k.out.find(x=>x.r===r); const cell=$(`[data-s="${i}"]`); if(cell) cell.textContent = money(e?e.st-e.amt:0); }); $('#ct').textContent = 'Total remito ' + money(k.total) + (k.ld+k.gd?` (desc. ${money(k.ld+k.gd)})`:'') + (k.capped?' · Ojo: un descuento supera el importe y se limitó al máximo':''); };
  if(hasDraft(dr)){ if(dr.general?.value>0){ $('#gt').value = dr.general.type; $('#gv').value = dr.general.value; } $('#gr').value = dr.reason||''; }
  $('#gv').oninput = tot; $('#gt').onchange = tot; draw();
  document.querySelectorAll('#mbox [data-promo]').forEach(btn => btn.onclick = () => { const p = promos.find(x=>x.id===btn.dataset.promo), d = p.data.descuento;
    if(d.tipo==='total'){ $('#gt').value = 'percent'; $('#gv').value = d.valor; }
    else { rows.forEach(r => { if((d.articulos||[]).includes(r.product)){ r.dt = 'percent'; r.dv = String(d.valor); } }); draw(); }
    $('#gr').value = d.motivo; usedPromo = p; tot(); status('Promo cargada: revisá y confirmá'); });
  $('#cx').onclick = () => orderDetail(id);
  $('#ok').onclick = async () => {
    const k = calc(); if(!k.out.length) return status('No hay nada para entregar');
    const hasDisc = k.ld + k.gd > 0; const reason = $('#gr').value.trim();
    if(hasDisc && !reason) return status('Escribí el motivo del descuento');
    // stock fresco
    $('#ok').disabled = true; status('Confirmando…', 0);
    try {
      const at = now(); const by = me().id;
      const lines = k.out.map(e => { const l = {product:e.r.product, code:e.r.code, name:e.r.name, unit:e.r.unit, qty:e.r.deliver, price:e.r.price};
        if(hasDisc){ l.listPrice = e.r.price; l.subtotal = e.st; l.finalTotal = e.st - e.amt; l.finalPrice = Math.round(l.finalTotal / l.qty); l.price = l.finalPrice; if(e.amt) l.discount = {product:l.product, name:l.name, type:e.r.dt, value:parseFloat(e.r.dv), reason, appliedBy:by, appliedAt:at, amount:e.amt}; }
        return l; });
      const shortfalls = rows.filter(r => r.deliver < r.qty).map(r => ({product:r.product, code:r.code, name:r.name, unit:r.unit, qty:r.qty-r.deliver, price:r.price, requested:r.qty}));
      const sellerId = o.sellerId || c?.sellerId; const pct = (sellers().find(s=>s.id===sellerId)||{}).percent||0;
      const upd8 = {...o, lines, confirmed:at, total:k.total, customer:{...(c||o.customer)}, sellerId, sellerSnapshot:{id:sellerId, name:sellerName(sellerId)}, commissionSnapshot:{sellerId, percent:pct, basisPoints:Math.round(pct*100), at}, confirmedBy:by};
      if(shortfalls.length){ upd8.shortfalls = shortfalls; upd8.partial = true; upd8.requestedLines = o.lines; upd8.requestedTotal = o.total; }
      if(hasDisc){ upd8.subtotal = k.sub; upd8.lineDiscountTotal = k.ld; upd8.generalDiscount = k.gd ? {type:$('#gt').value, value:parseFloat($('#gv').value), reason, amount:k.gd} : null; upd8.discountTotal = k.ld+k.gd; upd8.discounts = {lines: lines.filter(l=>l.discount).map(l=>l.discount), general: upd8.generalDiscount}; upd8.discountAppliedBy = by; upd8.discountAppliedAt = at; }
      // Una sola transacción en el servidor: revisa stock real, descuenta, numera y guarda.
      const saved = await DB.rpc('confirm_order', {p_order: upd8});
      S.orders[o.id] = saved; for(const l of lines){ const p = S.products[l.product]; if(p) S.products[l.product] = {...p, stock: p.stock - l.qty}; }
      if(usedPromo && hasDisc) DB.rpc('office_mark_applied', {p_id:usedPromo.id, p_detail:{titulo:usedPromo.data.titulo, pedido:o.id, numero:saved.number, cliente:o.customer?.name, total:saved.total, descuento:k.ld+k.gd}}).catch(()=>{});
      status('Remito N° '+num(saved.number)+' generado'); remito(o.id);
    } catch(e){ status('No se pudo confirmar: '+e.message, 8000); $('#ok').disabled=false; }
  };
}

async function voidOrder(id){
  const o = S.orders[id];
  const reason = await askText('Motivo de la anulación del remito N° '+num(o.number)+'. El stock entregado vuelve al depósito y el saldo del cliente se recalcula.');
  if(!reason) return;
  try { S.orders[id] = await DB.rpc('void_order', {p_id:id, p_reason:reason, p_by:me().id}); await reloadProducts();
    status('Remito anulado'); closeModal(); } catch(e){ status('Error: '+(e.message||e.code)); }
}

// Remito A4: mismo modelo que la app original (original y duplicado en hojas separadas)
const n2 = c => ((c||0)/100).toLocaleString('es-AR',{minimumFractionDigits:2,maximumFractionDigits:2});
function remitoHTML(o){
  const s = o.issuer || settings(); const c = o.customer || {};
  const logo = window.DOSBE_LOGO ? `<img class="logo" src="${window.DOSBE_LOGO}" alt="Dos-Be">` : '';
  const fecha = o.confirmed ? new Date(o.confirmed).toLocaleDateString('es-AR',{timeZone:TZ,day:'2-digit',month:'2-digit',year:'numeric'}) : '';
  const rows = o.lines.map(l => { const unit = l.listPrice ?? l.price, imp = l.subtotal ?? unit*l.qty;   // importe bruto: el descuento se resta abajo
    const d = l.discount ? `<div class="ds">Descuento ${l.discount.type==='percent'?esc(l.discount.value)+' %':'$ '+n2(l.discount.amount)} · −${n2(l.discount.amount)}</div>` : '';
    return `<tr><td class="c">${l.qty}</td><td><div>${esc(l.name)}</div><div class="cd">${esc(l.code)} · ${esc(l.unit||'unidad')}</div>${d}</td><td class="n">${n2(unit)}</td><td class="n">${n2(imp)}</td></tr>`; }).join('');
  const sum = o.discountTotal ? `<tr class="sb"><td colspan="3" class="n">Subtotal</td><td class="n">${n2(o.subtotal)}</td></tr>${o.lineDiscountTotal?`<tr class="sb"><td colspan="3" class="n">Descuentos por artículo</td><td class="n">−${n2(o.lineDiscountTotal)}</td></tr>`:''}${o.generalDiscount?.amount?`<tr class="sb"><td colspan="3" class="n">Descuento general${o.generalDiscount.type==='percent'?' ('+esc(o.generalDiscount.value)+' %)':''}</td><td class="n">−${n2(o.generalDiscount.amount)}</td></tr>`:''}` : '';
  const obs = [o.note, o.shortfalls?.length ? 'Faltantes sin cargo: '+o.shortfalls.map(x=>x.name+' x'+((x.requested||x.qty)-(o.lines.find(l=>l.product===x.product)?.qty||0))).join(', ') : ''].filter(Boolean).join(' · ');
  const copy = t => `<section><table class="hd"><tr><td class="em">${logo}<div><div class="nm">${esc(s.name||'Dos-Be')}</div><div class="sm">Repostería · Golosinas · Descartables</div><div class="sm">${esc(s.address)}</div><div class="sm">CUIT: ${esc(s.tax)}</div></div></td>
   <td class="rt"><div class="cp">${t}</div><div class="rm">REMITO</div><div class="nu">N.º ${num(o.number)}</div><div class="fe">Fecha: ${fecha}</div></td></tr></table>
   <div class="cl"><div class="cn">Cliente: ${esc(c.name)}</div><div class="sm">Domicilio: ${esc(c.address)||'—'}</div><div class="sm">CUIT: ${esc(c.tax)||'—'} &nbsp; &nbsp; Teléfono: ${esc(c.phone)||'—'}</div></div>
   <table class="it"><thead><tr><th class="c" style="width:11%">Cantidad</th><th style="width:54%">Descripción</th><th class="n" style="width:17%">Precio unitario</th><th class="n">Importe</th></tr></thead>
   <tbody>${rows}${sum}<tr class="tt"><td colspan="3" class="n">Total $</td><td class="n tv">${n2(o.total)}</td></tr></tbody></table>
   <p class="ob">Observaciones: ${esc(obs)||'—'}</p>
   <div class="fi"><span>Recibí conforme: ________________________</span><span>Aclaración / DNI: ________________________</span></div>
   <p class="lg">COMPROBANTE INTERNO · NO VÁLIDO COMO FACTURA</p></section>`;
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Remito ${num(o.number)} · ${esc(c.name)}</title><style>
@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font:12px/1.3 Arial,Helvetica,sans-serif;color:#111;margin:0;background:#fff}
section{max-width:190mm;margin:0 auto 10mm}section+section{break-before:page;page-break-before:always}
table{border-collapse:collapse;width:100%}.hd td{border:1.5px solid #333;vertical-align:middle;padding:12px}.em{display:flex;gap:16px;align-items:center;border-right:0}
.hd td.em{display:table-cell}.em>*{display:inline-block;vertical-align:middle}.logo{width:90px;height:auto;margin-right:16px}
.nm{font-size:30px;font-weight:700;margin-bottom:6px}.sm{font-size:12px;margin:3px 0}.rt{width:31%;text-align:center}.cp{font-size:21px;font-weight:700}.rm{font-size:13px;font-weight:700;margin:6px 0}.nu{font-size:21px;font-weight:700}.fe{margin-top:8px}
.cl{border:1.5px solid #333;border-top:0;padding:12px 16px}.cn{font-size:17px;font-weight:700;margin-bottom:8px}
.it th{background:#ececec;border:1.5px solid #333;padding:5px 9px;font-size:12px;text-align:left}.it td{border:1.5px solid #333;padding:5px 9px;vertical-align:middle}
.it thead{display:table-header-group}.it tr{break-inside:avoid;page-break-inside:avoid}.c{text-align:center}.n{text-align:right}.it th.n{text-align:right}.it th.c{text-align:center}
.cd{font-size:8px;color:#555;margin-top:2px}.ds{font-size:10px;color:#b4520a;margin-top:2px}.sb td{font-size:13px}
.tt td{font-size:19px;font-weight:700;padding:10px}.tt .tv{background:#222;color:#fff;font-size:21px}
.ob{margin:12px 0 30px;font-size:12px}.fi{display:flex;justify-content:space-between;font-size:12px}.lg{text-align:center;font-size:9px;color:#444;margin-top:22px}
</style></head><body>${copy('Original')}${copy('Duplicado')}<script>window.print&&setTimeout(()=>window.print(),300)<\/script></body></html>`;
}
function remito(id){
  const o = S.orders[id]; const html = remitoHTML(o);
  openModal(`<h3>Remito N° ${num(o.number)}</h3><iframe id="rf" title="Remito" style="width:100%;height:65vh;border:1px solid var(--ln);background:#fff;border-radius:8px"></iframe>
   <p class="mut">Imprimir abre el remito listo en A4: sale el original y el duplicado, cada uno en su hoja, igual que en la app anterior.</p>
   <div class="acts"><button id="bk">Volver al pedido</button><button id="dw">Descargar</button><button class="p" id="pr">Imprimir</button></div>`);
  $('#rf').srcdoc = html.replace(/<script>[\s\S]*?<\/script>/,'');
  $('#bk').onclick = () => orderDetail(id);
  $('#pr').onclick = () => { const w = window.open('', '_blank'); if(!w) return status('El navegador bloqueó la ventana. Usá Descargar.'); w.document.open(); w.document.write(html); w.document.close(); };
  if($('#dw')) $('#dw').onclick = () => save(`Remito_${num(o.number)}_${(o.customer?.name||'').replace(/[^\w]+/g,'_')}.html`, html, 'text/html');
}

// ---------- STOCK ----------
function stock(full){
  const brands = [...new Set(products().map(brand))].sort();
  const b = shell('Stock', `<input id="q" type="search" placeholder="Buscar artículo o código"><select id="fb"><option value="">Todas las marcas</option>${brands.map(x=>`<option>${esc(x)}</option>`).join('')}</select><select id="fl"><option value="">Todos</option><option value="low">En o bajo mínimo</option><option value="zero">Sin stock</option><option value="off">Dados de baja</option></select>${isAdmin()?'<button id="bi">Ingreso de mercadería</button><button id="bp">Precios por lote</button><button class="p" id="bn">Nuevo artículo</button>':''}${dl?'<button id="bx">Exportar a Excel</button>':''}`, full);
  if(full){ ['q','fb','fl'].forEach(i=>$('#'+i).addEventListener('input',()=>stock(false)));
    if($('#bn')){ $('#bn').onclick=()=>productEditor(); $('#bi').onclick=()=>entryForm(); $('#bp').onclick=()=>priceBatch(); }
    if($('#bx')) $('#bx').onclick = exportStock; }
  const q = ($('#q').value||'').toLowerCase(), fb = $('#fb').value, fl = $('#fl').value;
  const list = products(fl==='off').filter(p => (fl!=='off' || p.deletedAt) && (!fb || brand(p)===fb) && (!q || (p.name+' '+p.code).toLowerCase().includes(q)) && (fl!=='low' || p.stock<=(p.min||0)) && (fl!=='zero' || p.stock<=0));
  const val = list.reduce((s,p)=>s+Math.max(0,p.stock)*p.price,0);
  b.innerHTML = `<p class="mut">${list.length} artículos · ${list.reduce((s,p)=>s+Math.max(0,p.stock),0)} unidades · valorizado ${money(val)} a precio de venta</p><div class="scroll"><table class="stack"><thead><tr><th>Código</th><th>Artículo</th><th>Presentación</th><th class="n">Precio</th><th class="n">Stock</th><th class="n">Mín.</th>${isAdmin()?'<th></th>':''}</tr></thead><tbody>${list.map(p=>`<tr><td>${esc(p.code)}</td><td>${esc(p.name)}${p.public?'':' <span class="tag">Oculto en catálogo</span>'}${p.deletedAt?' <span class="tag red">Baja</span>':''}</td><td>${esc(p.unit)}</td><td class="n">${money(p.price)}</td><td class="n ${p.stock<=0?'red':p.stock<=(p.min||0)?'' :''}"><b>${p.stock}</b>${p.stock<=(p.min||0)&&p.stock>0?' <span class="tag or">bajo</span>':''}</td><td class="n">${p.min||0}</td>${isAdmin()?`<td><button class="s" data-e="${esc(p.id)}">Editar</button> <button class="s" data-a="${esc(p.id)}">Ajustar</button></td>`:''}</tr>`).join('')}</tbody></table></div>
  ${isAdmin()?movements():''}`;
  b.querySelectorAll('[data-e]').forEach(x=>x.onclick=()=>productEditor(x.dataset.e));
  b.querySelectorAll('[data-a]').forEach(x=>x.onclick=()=>adjustForm(x.dataset.a));
}
function movements(){
  const mv = [...Object.values(S.entries).map(e=>({d:e.date,t:'Ingreso',n:e.name,q:'+'+e.qty,x:e.note})), ...Object.values(S.adjustments).map(a=>({d:a.date,t:'Ajuste',n:a.name,q:(a.after-a.before>0?'+':'')+(a.after-a.before),x:[a.reason,a.detail].filter(Boolean).join(' · ')+' ('+(a.byName||a.by||'')+')'}))].sort((a,b)=>b.d.localeCompare(a.d)).slice(0,40);
  return `<h2>Últimos movimientos de stock</h2><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Tipo</th><th>Artículo</th><th class="n">Cant.</th><th>Detalle</th></tr></thead><tbody>${mv.map(m=>`<tr><td>${fmtDT(m.d)}</td><td>${m.t}</td><td>${esc(m.n)}</td><td class="n">${esc(m.q)}</td><td>${esc(m.x)}</td></tr>`).join('')}</tbody></table></div>`;
}
function productEditor(id){
  const p = id ? S.products[id] : {code:'',name:'',unit:'unidad',price:0,min:0,stock:0,public:true};
  openModal(`<h3>${id?'Editar artículo':'Nuevo artículo'}</h3><div class="grid">
   <label>Código<input id="pc" value="${esc(p.code)}"></label><label>Presentación<input id="pu" value="${esc(p.unit)}"></label></div>
   <label style="margin-top:12px">Nombre<input id="pn" value="${esc(p.name)}"></label>
   <div class="grid" style="margin-top:12px"><label>Precio ($)<input id="pp" inputmode="decimal" value="${p.price/100}"></label><label>Stock mínimo<input id="pm" type="number" min="0" value="${p.min||0}"></label>
   ${id?'':'<label>Stock inicial<input id="ps" type="number" min="0" value="0"></label>'}
   <label>Catálogo público<select id="pb"><option value="1" ${p.public?'selected':''}>Visible</option><option value="0" ${p.public?'':'selected'}>Oculto</option></select></label></div>
   ${id?'<p class="mut">El stock se cambia con Ingreso o Ajustar, así queda registrado.</p>':''}
   <div class="acts">${id?(p.deletedAt?'<button id="re" style="margin-inline-end:auto">Reactivar</button>':'<button class="d" id="dl" style="margin-inline-end:auto">Dar de baja</button>'):''}<button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const d = {...p, code:$('#pc').value.trim(), name:$('#pn').value.trim(), unit:$('#pu').value.trim()||'unidad', price:toCents($('#pp').value), min:parseInt($('#pm').value)||0, public:$('#pb').value==='1'};
    if(!d.code || !d.name) return status('Completá código y nombre');
    if(products(true).some(x=>x.code.toLowerCase()===d.code.toLowerCase() && x.id!==id)) return status('Ese código ya existe');
    try { if(!id){ d.id = uid(); d.stock = parseInt($('#ps').value)||0; await put('products', d.id, d); }
      else S.products[id] = await DB.rpc('update_product', {p: d});
      status('Artículo guardado'); closeModal(); } catch(e){ status('No se pudo guardar: '+e.message, 6000); } };
  if($('#dl')) $('#dl').onclick = async () => { if(!await ask('¿Dar de baja '+p.name+'? Deja de aparecer en pedidos y catálogo; el historial se conserva.')) return; S.products[id] = await DB.rpc('update_product', {p:{...p, deletedAt:now(), public:false}}); status('Artículo dado de baja'); closeModal(); };
  if($('#re')) $('#re').onclick = async () => { const d={...p}; delete d.deletedAt; S.products[id] = await DB.rpc('update_product', {p:d}); status('Artículo reactivado'); closeModal(); };
}
function entryForm(){
  let rows = [];
  openModal(`<h3>Ingreso de mercadería</h3><label>Artículo<input id="ep" list="pr2" placeholder="Buscar por nombre o código"></label><datalist id="pr2">${products().map(p=>`<option value="${esc(p.code+' | '+p.name)}">`).join('')}</datalist><div id="er" style="margin-top:10px"></div><label style="margin-top:12px">Nota (proveedor, factura)<input id="en"></label><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Registrar ingreso</button></div>`);
  const draw = () => { $('#er').innerHTML = rows.length?`<table><tbody>${rows.map((r,i)=>`<tr><td>${esc(S.products[r.p].name)}<br><span class="mut">Stock actual ${S.products[r.p].stock}</span></td><td class="n"><input type="number" min="1" value="${r.q}" data-i="${i}" style="width:90px"></td><td><button class="s" data-x="${i}" aria-label="Quitar">✕</button></td></tr>`).join('')}</tbody></table>`:'<p class="mut">Agregá artículos y cantidades.</p>';
    $('#er').querySelectorAll('[data-i]').forEach(x=>x.oninput=()=>rows[+x.dataset.i].q=Math.max(1,parseInt(x.value)||1)); $('#er').querySelectorAll('[data-x]').forEach(x=>x.onclick=()=>{rows.splice(+x.dataset.x,1);draw();}); };
  $('#ep').addEventListener('change',()=>{ const raw=$('#ep').value.trim(), code=raw.split(' | ')[0].trim().toLowerCase(), low=raw.toLowerCase(); if(!raw) return;
    const hits = products().filter(p=>p.code.toLowerCase()===code); const p = hits[0] || (()=>{ const m=products().filter(p=>p.name.toLowerCase().includes(low)); return m.length===1?m[0]:null; })();
    if(!p){ status('No encontré un único artículo con "'+raw+'". Elegilo de la lista.'); return; }
    const ex = rows.find(r=>r.p===p.id); if(ex) ex.q++; else rows.push({p:p.id,q:1}); $('#ep').value=''; draw(); }); draw();
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { if(!rows.length) return status('Agregá al menos un artículo'); if(rows.some(r=>!(r.q>0))) return status('Revisá las cantidades'); $('#sv').disabled=true; const note=$('#en').value.trim(); let done=0;
    try { for(const r of rows){ const p=S.products[r.p]; const e = await DB.rpc('add_entry', {p_entry:{id:uid(), date:now(), product:p.id, code:p.code, name:p.name, unit:p.unit, qty:r.q, note, by:me().id}}); S.entries[e.id] = e; S.products[p.id] = {...p, stock:e.after}; done++; }
      status('Ingreso registrado: '+done+' artículos'); closeModal(); }
    catch(err){ status(`Se registraron ${done} de ${rows.length} artículos. Error: ${err.message}. Lo ya registrado quedó bien; reintentá el resto.`, 9000); rows.splice(0,done); draw(); $('#sv').disabled=false; } };
}
function adjustForm(id){
  const p = S.products[id];
  openModal(`<h3>Ajustar stock · ${esc(p.name)}</h3><p>Stock actual: <b>${p.stock}</b></p><div class="grid"><label>Stock real contado<input id="aq" type="number" value="${p.stock}"></label><label>Motivo<select id="ar"><option>Error de carga</option><option>Rotura</option><option>Vencimiento</option><option>Conteo físico</option><option>Otro</option></select></label></div><label style="margin-top:12px">Detalle<input id="ad"></label><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar ajuste</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const after = parseInt($('#aq').value); if(isNaN(after)) return status('Ingresá un número'); if(after===p.stock) return closeModal();
    if(after < 0) return status('El stock no puede ser negativo');
    const before = p.stock;
    const a = {id:uid(), requestKey:uid(), date:now(), product:p.id, code:p.code, name:p.name, unit:p.unit, before, after, reason:$('#ar').value, detail:$('#ad').value.trim(), by:me().id, byName:me().name};
    try { const saved = await DB.rpc('adjust_stock', {p_adj:a}); S.adjustments[a.id] = saved; S.products[p.id] = {...p, stock:after}; status('Ajuste guardado'); closeModal(); }
    catch(e){ status(e.message+(/cambió/.test(e.message)?'. Volvé a abrir el ajuste.':''), 7000); } };
}
function priceBatch(){
  const brands=[...new Set(products().map(brand))].sort();
  openModal(`<h3>Actualizar precios por lote</h3><div class="grid"><label>Marca<select id="xb"><option value="">Todas</option>${brands.map(x=>`<option>${esc(x)}</option>`).join('')}</select></label><label>Que contenga<input id="xq" placeholder="Ej.: Cintitas"></label><label>Tipo<select id="xt"><option value="pct">Aumento %</option><option value="set">Precio fijo $</option></select></label><label>Valor<input id="xv" type="number" step="any"></label></div><div id="xp" style="margin-top:12px"></div><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Aplicar</button></div>`);
  const sel = () => products().filter(p=>(!$('#xb').value||brand(p)===$('#xb').value)&&(!$('#xq').value||p.name.toLowerCase().includes($('#xq').value.toLowerCase())));
  const np = p => { const v=parseFloat($('#xv').value); if(isNaN(v)) return p.price; return $('#xt').value==='pct'? Math.round(p.price*(1+v/100)/100)*100 : Math.round(v*100); };
  const pv = () => { const l=sel(); $('#xp').innerHTML=`<p class="mut">${l.length} artículos</p><div class="scroll" style="max-height:40vh;overflow:auto"><table><tbody>${l.map(p=>`<tr><td>${esc(p.name)}</td><td class="n">${money(p.price)}</td><td class="n"><b>${money(np(p))}</b></td></tr>`).join('')}</tbody></table></div>`; };
  ['xb','xq','xt','xv'].forEach(i=>$('#'+i).addEventListener('input',pv)); pv();
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const l=sel().filter(p=>np(p)!==p.price); if(!l.length) return status('No hay cambios'); if(!await ask(`¿Cambiar el precio de ${l.length} artículos? Los remitos ya confirmados no cambian.`)) return; status('Actualizando…',0); try { for(const p of l) S.products[p.id] = await DB.rpc('update_product', {p:{...p, price:np(p)}}); status(l.length+' precios actualizados'); closeModal(); } catch(e){ status('Se cortó la actualización: '+e.message, 8000); rerender(); } };
}
function exportStock(){
  const rows = [['Código','Artículo','Presentación','Precio','Stock','Mínimo','Catálogo']].concat(products().map(p=>[p.code,p.name,p.unit,(p.price/100).toFixed(2).replace('.',','),p.stock,p.min||0,p.public?'Sí':'No']));
  save(`Stock_DosBe_${todayAR()}.csv`, '\ufeff'+rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\r\n'), 'text/csv');
}

// ---------- CLIENTES ----------
function clientes(full){
  const b = shell('Clientes', `<input id="q" type="search" placeholder="Buscar por nombre o CUIT"><select id="fv"><option value="">Todos los vendedores</option>${sellers().map(s=>`<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}<option value="none">Sin asignar</option></select><button class="p" id="bn">Nuevo cliente</button>`, full);
  if(full){ ['q','fv'].forEach(i=>$('#'+i).addEventListener('input',()=>clientes(false))); $('#bn').onclick=()=>clientEditor(); }
  const q=($('#q').value||'').toLowerCase(), qt=normTax(q), fv=$('#fv').value;
  const list = clients().filter(c=>(!q || c.name.toLowerCase().includes(q) || (qt.length>=3 && normTax(c.tax).includes(qt))) && (!fv || (fv==='none'?!c.sellerId:c.sellerId===fv)));
  b.innerHTML = `<p class="mut">${list.length} clientes</p><div class="scroll"><table class="stack"><thead><tr><th>Cliente</th><th>CUIT</th><th>Dirección</th><th>Vendedor</th><th class="n">Saldo</th><th></th></tr></thead><tbody>${list.map(c=>{const a=account(c.id);return `<tr><td><b>${esc(c.name)}</b>${a.blocked?' <span class="tag red">Bloqueado</span>':''}${a.late.length?' <span class="tag or">+20 días</span>':''}</td><td>${esc(c.tax)||'<span class="red">Falta</span>'}</td><td>${esc(c.address)}</td><td>${esc(sellerName(c.sellerId))}</td><td class="n">${money(a.balance)}</td><td><button class="s" data-e="${esc(c.id)}">Ficha</button>${isAdmin()?` <button class="s" data-a="${esc(c.id)}">Cuenta</button>`:''}</td></tr>`}).join('')}</tbody></table></div>`;
  b.querySelectorAll('[data-e]').forEach(x=>x.onclick=()=>clientEditor(x.dataset.e));
  b.querySelectorAll('[data-a]').forEach(x=>x.onclick=()=>accountDetail(x.dataset.a));
}
function clientEditor(id){
  const c = id ? S.clients[id] : {name:'',tax:'',address:'',phone:'',contact:'',deliveryHours:'',deliveryNotes:'',sellerId:''};
  const F = [['name','Nombre o razón social'],['tax','CUIT (obligatorio)'],['address','Dirección'],['phone','Teléfono'],['contact','Contacto'],['deliveryHours','Horario de entrega'],['deliveryNotes','Notas de entrega']];
  openModal(`<h3>${id?'Ficha de cliente':'Nuevo cliente'}</h3><div class="grid">${F.map(([k,l])=>`<label>${l}<input id="c_${k}" value="${esc(c[k])}"></label>`).join('')}
   <label>Vendedor habitual<select id="c_seller" ${isAdmin()?'':'disabled'}><option value="">Sin asignar</option>${sellers().map(s=>`<option value="${esc(s.id)}" ${c.sellerId===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}</select></label></div>
   ${id && c.sellerHistory?.length?`<p class="mut">Historial de vendedor: ${c.sellerHistory.map(h=>`${esc(h.to?.name||'—')} (${fmtD(h.at)}, ${esc(h.byName||h.by)})`).join(' → ')}</p>`:''}
   <div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const d = {...c}; F.forEach(([k])=>d[k]=$('#c_'+k).value.trim());
    if(!d.name) return status('Falta el nombre');
    const t = normTax(d.tax); if(!id && t.length!==11) return status('El CUIT es obligatorio (11 dígitos)');
    if(t.length===11) d.tax = t.slice(0,2)+'-'+t.slice(2,10)+'-'+t.slice(10);
    const dup = clients().find(x=>x.id!==id && t && normTax(x.tax)===t); if(dup) return status('Ya existe un cliente con ese CUIT: '+dup.name);
    const ns = isAdmin() ? $('#c_seller').value : (c.sellerId || (id?'':me().seller));
    if(ns !== (c.sellerId||'')){ d.sellerHistory=[...(c.sellerHistory||[]), {from:c.sellerId?{id:c.sellerId,name:sellerName(c.sellerId)}:null, to:ns?{id:ns,name:sellerName(ns)}:null, by:me().id, byName:me().name, at:now()}]; d.sellerId = ns; }
    if(!id){ d.id=uid(); d.created=now(); }
    await put('clients', d.id, d); status('Cliente guardado'); closeModal(); };
}

// ---------- CUENTA CORRIENTE ----------
function cuentas(full){
  const b = shell('Cuenta corriente', `<input id="q" type="search" placeholder="Buscar cliente"><select id="fo"><option value="debt">Mayor deuda primero</option><option value="late">Más atrasados primero</option><option value="name">Nombre</option></select><label class="row" style="color:inherit;font-weight:400"><input type="checkbox" id="fz" style="width:auto"> Ver saldados</label>${isAdmin()?'<button class="p" id="bc">Registrar cobro</button>':''}`, full);
  if(full){ ['q','fo','fz'].forEach(i=>$('#'+i).addEventListener('input',()=>cuentas(false))); if($('#bc')) $('#bc').onclick=()=>paymentForm(); }
  const q=($('#q').value||'').toLowerCase(), fo=$('#fo').value, fz=$('#fz').checked;
  let list = clients().map(c=>({c,a:account(c.id)})).filter(x=>(fz || x.a.balance!==0) && (!q || x.c.name.toLowerCase().includes(q)));
  list.sort(fo==='name'?(x,y)=>x.c.name.localeCompare(y.c.name,'es'):fo==='late'?(x,y)=>(Math.max(0,...y.a.unpaid.map(i=>i.days)))-(Math.max(0,...x.a.unpaid.map(i=>i.days))):(x,y)=>y.a.balance-x.a.balance);
  const tot = list.reduce((s,x)=>s+Math.max(0,x.a.balance),0);
  const pays = Object.values(S.payments).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,30);
  b.innerHTML = `<div class="kpis"><div class="kpi hi"><b>${money(tot)}</b><span>Total a cobrar</span></div><div class="kpi"><b>${list.filter(x=>x.a.blocked).length}</b><span>Bloqueados (3+ remitos impagos)</span></div><div class="kpi"><b>${list.filter(x=>x.a.late.length).length}</b><span>Con remitos de más de 20 días</span></div></div>
  <div class="scroll"><table class="stack"><thead><tr><th>Cliente</th><th>Vendedor</th><th class="n">Remitos impagos</th><th class="n">Más viejo</th><th class="n">Saldo</th><th></th></tr></thead><tbody>${list.map(x=>`<tr><td><b>${esc(x.c.name)}</b> ${x.a.blocked?'<span class="tag red">Bloqueado</span>':''} ${x.a.credit?'<span class="tag grn">A favor</span>':''}</td><td>${esc(sellerName(x.c.sellerId))}</td><td class="n">${x.a.unpaid.length}</td><td class="n ${x.a.late.length?'red':''}">${x.a.unpaid.length?Math.max(...x.a.unpaid.map(i=>i.days))+' días':''}</td><td class="n"><b>${money(x.a.balance)}</b></td><td><button class="s" data-a="${esc(x.c.id)}">Detalle</button></td></tr>`).join('')}</tbody></table></div>
  <h2>Últimos cobros</h2><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Cliente</th><th>Medio / nota</th><th class="n">Importe</th><th></th></tr></thead><tbody>${pays.map(p=>`<tr><td>${fmtDT(p.date)}</td><td>${esc(S.clients[p.client]?.name||'—')}</td><td>${esc(p.note)} ${p.status==='Anulado'?'<span class="tag red">Anulado</span>':''}</td><td class="n">${money(p.amount)}</td><td>${isAdmin()&&p.status!=='Anulado'?`<button class="s d" data-v="${esc(p.id)}">Anular</button>`:''}</td></tr>`).join('')}</tbody></table></div>`;
  b.querySelectorAll('[data-a]').forEach(x=>x.onclick=()=>accountDetail(x.dataset.a));
  b.querySelectorAll('[data-v]').forEach(x=>x.onclick=()=>voidPayment(x.dataset.v));
}
function accountDetail(cid){
  const c = S.clients[cid], a = account(cid);
  const pays = Object.values(S.payments).filter(p=>p.client===cid).sort((x,y)=>y.date.localeCompare(x.date));
  openModal(`<h3>${esc(c.name)}</h3><div class="kpis"><div class="kpi hi"><b>${money(a.balance)}</b><span>Saldo</span></div><div class="kpi"><b>${money(a.total)}</b><span>Remitos confirmados</span></div><div class="kpi"><b>${money(a.paid)}</b><span>Cobrado</span></div></div>
  ${a.blocked?`<div class="warn r">Bloqueado: ${a.unpaid.length} remitos sin saldar. No se pueden confirmar pedidos nuevos.</div>`:''}
  <h2>Remitos (los cobros se aplican al más viejo primero)</h2><div class="scroll"><table class="stack"><thead><tr><th>N°</th><th>Fecha</th><th class="n">Días</th><th class="n">Total</th><th class="n">Aplicado</th><th class="n">Pendiente</th></tr></thead><tbody>${a.items.slice().reverse().map(i=>`<tr><td><a href="#" data-o="${esc(i.o.id)}">${num(i.o.number)}</a></td><td>${fmtD(i.o.confirmed)}</td><td class="n ${i.due&&i.days>20?'red':''}">${i.due?i.days:''}</td><td class="n">${money(i.o.total)}</td><td class="n">${money(i.paid)}</td><td class="n"><b>${i.due?money(i.due):'<span class="grn">Saldado</span>'}</b></td></tr>`).join('')}</tbody></table></div>
  <h2>Cobros</h2><div class="scroll"><table class="stack"><thead><tr><th>Fecha</th><th>Medio / nota</th><th class="n">Importe</th></tr></thead><tbody>${pays.map(p=>`<tr><td>${fmtDT(p.date)}</td><td>${esc(p.note)} ${p.status==='Anulado'?`<span class="tag red">Anulado: ${esc(p.voidReason)}</span>`:''}</td><td class="n">${money(p.amount)}</td></tr>`).join('')||'<tr><td colspan="3" class="mut">Sin cobros</td></tr>'}</tbody></table></div>
  <div class="acts">${isAdmin()?'<button class="p" id="pc">Registrar cobro</button>':''}<button id="cl">Cerrar</button></div>`);
  $('#cl').onclick = closeModal; if($('#pc')) $('#pc').onclick = () => paymentForm(cid);
  document.querySelectorAll('#mbox [data-o]').forEach(x=>x.onclick=e=>{e.preventDefault(); orderDetail(x.dataset.o);});
}
function paymentForm(cid){
  openModal(`<h3>Registrar cobro</h3><div class="grid"><label>Cliente<input id="yc" list="cl3" value="${cid?esc(S.clients[cid].name):''}"></label><label>Importe ($)<input id="ya" inputmode="decimal"></label><label>Medio<select id="ym"><option>Efectivo</option><option>Transferencia</option><option>Mercado Pago</option><option>Cheque</option><option>Otro</option></select></label><label>Nota<input id="yn" placeholder="Opcional"></label></div><datalist id="cl3">${clients().map(c=>`<option value="${esc(c.name)}">`).join('')}</datalist><div id="yi"></div><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar cobro</button></div>`);
  const fc = () => clients().find(c=>c.name.toLowerCase()===$('#yc').value.trim().toLowerCase());
  const info = () => { const c=fc(); if(!c){$('#yi').innerHTML='';return;} const a=account(c.id), v=toCents($('#ya').value); $('#yi').innerHTML=`<p class="mut">Saldo actual ${money(a.balance)}</p>${v>a.balance?`<div class="warn">El importe supera la deuda por ${money(v-Math.max(0,a.balance))}. Quedará saldo a favor del cliente.</div>`:''}`; };
  $('#yc').addEventListener('change',info); $('#ya').addEventListener('input',info); info();
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const c=fc(); if(!c) return status('Elegí un cliente'); const v=toCents($('#ya').value); if(v<=0) return status('Ingresá el importe');
    const p={id:uid(), date:now(), client:c.id, amount:v, note:[$('#ym').value, $('#yn').value.trim()].filter(Boolean).join(' · '), by:me().id};
    await put('payments', p.id, p); status('Cobro registrado: '+money(v)); accountDetail(c.id); };
}
async function voidPayment(id){ const p=S.payments[id]; const r=await askText(`Motivo para anular el cobro de ${money(p.amount)} de ${S.clients[p.client]?.name||''}`); if(!r) return; await upd('payments', id, {status:'Anulado', voidedBy:me().id, voidedAt:now(), voidReason:r}); status('Cobro anulado'); }

// ---------- COMISIONES ----------
function comisiones(full){
  const b = shell('Comisiones semanales', '', full);
  const paid = commissionPaidByOrder();
  const conf = Object.values(S.orders).filter(o=>o.status==='Confirmado' && commissionOf(o)>0);
  const weeks = {};
  conf.forEach(o => { const k = o.commissionSnapshot.sellerId+'|'+weekStart(o.confirmed); (weeks[k] ||= {seller:o.commissionSnapshot.sellerId, week:weekStart(o.confirmed), sales:0, com:0, paid:0, orders:[]}); const w=weeks[k]; w.sales+=o.total; w.com+=commissionOf(o); w.paid+=Math.min(paid[o.id]||0, commissionOf(o)); w.orders.push(o); });
  const list = Object.values(weeks).sort((a,b)=>b.week.localeCompare(a.week));
  const owed = list.reduce((s,w)=>s+w.com-w.paid,0);
  const wEnd = w => { const d=new Date(w+'T12:00:00Z'); d.setUTCDate(d.getUTCDate()+6); return d.toISOString().slice(0,10); };
  const f = d => d.slice(8,10)+'/'+d.slice(5,7);
  b.innerHTML = `<div class="kpis"><div class="kpi hi"><b>${money(owed)}</b><span>Comisiones pendientes de pago</span></div>${sellers().map(s=>`<div class="kpi"><b>${s.percent||0} %</b><span>${esc(s.name)}</span></div>`).join('')}</div>
  <p class="mut">Semanas de lunes a domingo (hora Argentina). Se calcula sobre el total neto de cada remito confirmado; los anulados no cuentan.</p>
  <div class="scroll"><table class="stack"><thead><tr><th>Semana</th><th>Vendedor</th><th class="n">Remitos</th><th class="n">Ventas</th><th class="n">Comisión</th><th class="n">Pagado</th><th class="n">Pendiente</th><th></th></tr></thead><tbody>${list.map((w,i)=>`<tr><td>${f(w.week)} al ${f(wEnd(w.week))}</td><td>${esc(sellerName(w.seller))}</td><td class="n">${w.orders.length}</td><td class="n">${money(w.sales)}</td><td class="n">${money(w.com)}</td><td class="n">${money(w.paid)}</td><td class="n"><b>${money(w.com-w.paid)}</b></td><td>${isAdmin()&&w.com-w.paid>0?`<button class="s p" data-w="${i}">Pagar</button>`:''}</td></tr>`).join('')||'<tr><td colspan="8" class="mut">Sin comisiones</td></tr>'}</tbody></table></div>`;
  b.querySelectorAll('[data-w]').forEach(x=>x.onclick=async()=>{ const w=list[+x.dataset.w]; const amt=w.com-w.paid; if(!await ask(`¿Registrar el pago de ${money(amt)} a ${sellerName(w.seller)} por la semana del ${f(w.week)}?`)) return;
    const alloc = w.orders.map(o=>({orderId:o.id, number:o.number, amount:commissionOf(o)-Math.min(paid[o.id]||0,commissionOf(o))})).filter(a=>a.amount>0);
    const p={id:uid(), requestKey:uid(), sellerId:w.seller, seller:sellerName(w.seller), period:w.week, amount:amt, date:todayAR(), note:'Semana '+f(w.week)+' al '+f(wEnd(w.week)), allocations:alloc, by:me().id, createdAt:now()};
    await put('commissionPayments', p.id, p); status('Pago de comisión registrado'); });
}

// ---------- AJUSTES ----------
function ajustes(full){
  const b = shell('Ajustes', '', full);
  const s = settings(); const A = isAdmin();
  b.innerHTML = `<h2>Mi cuenta</h2><p>${esc(me().name)} · usuario <b>${esc(me().id)}</b> · ${esc(ROLE_NAMES[me().role])}</p><button id="mp">Cambiar mi contraseña</button>
  <h2>Datos de la empresa (salen en el remito)</h2><div class="grid"><label>Nombre<input id="sn" value="${esc(s.name)}" ${A?'':'disabled'}></label><label>Dirección<input id="sa" value="${esc(s.address)}" ${A?'':'disabled'}></label><label>CUIT<input id="st" value="${esc(s.tax)}" ${A?'':'disabled'}></label><label>Próximo N° de remito<input id="sx" type="number" value="${s.next||1}" ${A?'':'disabled'}></label></div>
  <h2>Vendedores y comisión</h2><div class="grid">${sellers().map((v,i)=>`<label>${esc(v.name)} · % comisión<input data-p="${i}" type="number" step="0.5" min="0" value="${v.percent||0}" ${A?'':'disabled'}></label>`).join('')}</div>
  ${A?'<div class="acts" style="justify-content:flex-start"><button class="p" id="ss">Guardar ajustes</button></div>':''}
  ${A?`<h2>Respaldo</h2><p>Descarga todo (stock, clientes, pedidos, cobros, ajustes y comisiones) en el mismo formato JSON que la app anterior.</p><div class="row"><button id="bk">Descargar respaldo JSON</button>${me().owner?'<label class="row" style="color:inherit;font-weight:600"><span>Importar respaldo</span><input type="file" id="imp" accept=".json,.txt,application/json" style="width:auto"></label>':''}</div><p class="mut" id="impst"></p>`:''}
  <p class="note">${Object.keys(S.products).length} artículos · ${Object.keys(S.clients).length} clientes · ${Object.keys(S.orders).length} pedidos visibles · ${Object.keys(S.payments).length} cobros</p>`;
  $('#mp').onclick = changeMyPassword;
  if($('#ss')) $('#ss').onclick = async () => { const sl = sellers().map((v,i)=>({...v, percent: parseFloat(document.querySelector(`[data-p="${i}"]`).value)||0}));
    try { await upd('meta', 'settings', {name:$('#sn').value.trim(), address:$('#sa').value.trim(), tax:$('#st').value.trim(), next:parseInt($('#sx').value)||1, sellers:sl}); status('Ajustes guardados'); } catch(e){ status('No se pudo guardar: '+e.message, 6000); } };
  if($('#bk')) $('#bk').onclick = () => { const out = {products:Object.values(S.products), clients:Object.values(S.clients), orders:Object.values(S.orders), entries:Object.values(S.entries), payments:Object.values(S.payments), settings:{name:s.name,address:s.address,tax:s.tax}, next:s.next, stockAdjustments:Object.values(S.adjustments), commissionPayments:Object.values(S.commissionPayments), maintenance:s.maintenance||{}, exportedAt:now()};
    save(`Respaldo_Dos-Be_${todayAR()}.json`, JSON.stringify(out,null,1), 'application/json'); };
  if($('#imp')) $('#imp').onchange = e => importBackup(e.target.files[0]);
}
async function importBackup(file){
  if(!file) return; let d; try { d = JSON.parse(await file.text()); } catch(_){ return status('Ese archivo no es un respaldo JSON válido', 6000); }
  const map = {products:'products', clients:'clients', orders:'orders', entries:'entries', payments:'payments', stockAdjustments:'adjustments', adjustments:'adjustments', commissionPayments:'commissionPayments'};
  const parts = Object.entries(map).filter(([k]) => Array.isArray(d[k]));
  if(!parts.length) return status('El archivo no tiene datos de Dos-Be', 6000);
  const resumen = parts.map(([k]) => `${d[k].length} ${k}`).join(', ');
  if(!await ask(`Importar ${resumen}. Los registros con el mismo código se reemplazan por los del archivo. ¿Seguimos?`)) { $('#imp').value=''; return; }
  try { for(const [k,col] of parts){ $('#impst').textContent = 'Importando '+k+'…'; await DB.upsert(col, d[k].filter(x=>x && x.id).map(x => ({id:String(x.id), data:x}))); }
    const cur = settings(); const meta = {...cur, ...(d.settings||{}), next: Math.max(d.next||1, cur.next||1), maintenance: d.maintenance || cur.maintenance || {}, sellers: cur.sellers || SELLERS_DEFAULT, importedFrom: todayAR()};
    await put('meta', 'settings', meta); $('#impst').textContent = 'Respaldo importado: '+resumen+'.'; await loadData(); views[view](true); }
  catch(e){ $('#impst').textContent = 'Se cortó la importación: '+e.message+'. Podés volver a importar el mismo archivo sin duplicar nada.'; }
}
async function changeMyPassword(){
  openModal(`<h3>Cambiar mi contraseña</h3><label>Nueva contraseña (mínimo 8 caracteres)<input id="np1" type="password" autocomplete="new-password"></label><label style="margin-top:12px">Repetila<input id="np2" type="password" autocomplete="new-password"></label><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const a=$('#np1').value, b2=$('#np2').value; if(a.length<8) return status('Mínimo 8 caracteres'); if(a!==b2) return status('Las contraseñas no coinciden');
    try { await DB.changeMyPassword(a); status('Contraseña cambiada'); closeModal(); } catch(e){ status('No se pudo cambiar: '+e.message, 6000); } };
}

// ---------- OFICINA VIRTUAL (solo la dueña) ----------
const OF = {reports:[], proposals:[], log:[], settings:null, approved:[], loaded:false, busy:false, scene:null, tab:'tablero'};
const AG = {stock:'Encargado de Depósito', clientes:'Analista de Clientes', comercial:'Ejecutivo Comercial', jefa:'Candela · Jefa'};
const KIND = {reponer:'Reposición', promo_inmovilizado:'Promo inmovilizado', oferta_cliente:'Oferta a cliente', reactivacion:'Reactivación', cobranza:'Cobranza', aviso_vendedor:'Aviso a vendedor'};
const PRIO = {alta:'red', media:'or', baja:''};
async function ofLoad(){
  const since = new Date(Date.now() - 70*864e5).toISOString();
  const [reports, proposals, log, st] = await Promise.all([
    DB.select('office_reports', 'id,run_id,agent,created_at,trigger,data', {gte:['created_at', since], order:['created_at', false], limit:60}),
    DB.select('office_proposals', '*', {order:['created_at', false], limit:200}),
    DB.select('office_log', '*', {order:['created_at', false], limit:200}),
    DB.select('office_settings', 'id,data', {eq:{id:'settings'}})]);
  Object.assign(OF, {reports, proposals, log, settings: st[0]?.data || {}, loaded:true});
  ofApproved();
}
function ofApproved(){ const lim = Date.now() - 30*864e5; OF.approved = OF.proposals.filter(p => p.status==='aprobada' && p.data?.descuento && Date.parse(p.decided_at||p.created_at) > lim); }
async function ofLoadApproved(){ if(!me().owner) return; try { OF.proposals = await DB.select('office_proposals', '*', {in:['status',['aprobada']], order:['created_at', false], limit:100}); ofApproved(); } catch(_){} }
const ofLatest = a => OF.reports.find(r => r.agent === a);
const ofPending = () => OF.proposals.filter(p => p.status === 'pendiente');
function ofStates(){
  const s = ofLatest('stock'), c = ofLatest('clientes'), m = ofLatest('comercial'), pend = ofPending().length;
  if(OF.busy) return {stock:{estado:'trabajando'}, clientes:{estado:'trabajando'}, comercial:{estado:'trabajando'}, jefa:{estado:'quieto', texto:'Esperando informes'}};
  const sr = s?.data?.resumen || {}, cr = c?.data?.resumen || {};
  const stAl = (sr.sinStockConVentas||0) + (sr.stockBajo||0), clAl = (cr.bloqueados||0) + (cr.cercaBloqueo||0) + (cr.deudaVencida||0);
  return {
    stock: !s ? {estado:'quieto', texto:'Sin informes todavía'} : stAl ? {estado:'alerta', texto:stAl+' alertas de stock'} : {estado:'listo'},
    clientes: !c ? {estado:'quieto', texto:'Sin informes todavía'} : clAl ? {estado:'alerta', texto:clAl+' clientes con deuda en riesgo'} : {estado:'listo'},
    comercial: !m ? {estado:'quieto', texto:'Sin informes todavía'} : pend ? {estado:'aprobacion', texto:pend+' propuestas para aprobar'} : {estado:'listo', texto:'Sin pendientes'},
    jefa: pend ? {estado:'aprobacion', texto:pend+' pendientes en la bandeja'} : {estado:'listo', texto:'Bandeja al día'}
  };
}
const use3D = () => innerWidth >= 760 && window.Office3D && Office3D.canWebGL();
async function oficina(full){
  if(!me().owner) return route();
  if(full){
    $('#main').innerHTML = `<h1>Oficina Virtual</h1>
      <div class="bar"><button class="p" id="ofrun">Que trabajen ahora</button><span class="mut" id="oflast"></span><span style="flex:1"></span><button id="ofcfg">Configuración</button></div>
      <style>#ofscene{height:min(62vh,560px);border-radius:14px;background:#f3e6d6;margin-bottom:16px;overflow:hidden}
      .of2d{display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));margin-bottom:16px}
      .of2d button{display:grid;justify-items:center;gap:6px;padding:16px 10px;border-radius:14px;background:var(--card);min-height:120px;text-align:center}
      .of2d .av{width:54px;height:54px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:20px;color:#fff;background:#161616}
      .of2d .boss{grid-column:1/-1;background:var(--soft);border:2px solid var(--or)}
      .ofst{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700}.ofst::before{content:'';width:9px;height:9px;border-radius:50%;background:var(--c)}
      .tabs{display:flex;gap:4px;overflow-x:auto;border-bottom:2px solid var(--ln);margin:6px 0 14px}.tabs button{border:0;border-bottom:3px solid transparent;border-radius:0;background:none;flex:none}.tabs button.on{border-color:var(--or)}
      .pcard{border:1px solid var(--ln);border-radius:12px;padding:14px;margin-bottom:12px;background:var(--card)}.pcard h4{margin:6px 0;font-size:18px}
      .pcard dl{display:grid;grid-template-columns:8em 1fr;gap:4px 10px;margin:8px 0;font-size:15px}.pcard dt{color:var(--mut);font-weight:600}.pcard dd{margin:0}
      .msg{background:var(--bg);border:1px dashed var(--ln);border-radius:8px;padding:8px 10px;margin:6px 0;font-size:14px;white-space:pre-wrap}
      .cmp{font-size:13px;font-weight:700}.cmp.up{color:var(--red)}.cmp.dn{color:var(--grn)}
      @media(max-width:600px){.pcard dl{grid-template-columns:1fr}}</style>
      <div id="ofscene"></div><div class="tabs" id="oftabs"></div><div id="body"></div>`;
    $('#ofrun').onclick = ofRun; $('#ofcfg').onclick = ofConfig;
    if(!OF.loaded){ $('#body').innerHTML = '<p class="mut">Cargando la oficina…</p>'; try { await ofLoad(); } catch(e){ $('#body').innerHTML = `<div class="warn r">No se pudo cargar la oficina: ${esc(e.message)}</div>`; return; } }
    ofScene();
  }
  if(!$('#oftabs')) return;
  const pend = ofPending().length;
  const tabs = [['tablero','Tablero'],['bandeja','Pendientes'+(pend?` (${pend})`:'')],['stock','Depósito'],['clientes','Clientes'],['historial','Semana a semana'],['registro','Registro']];
  $('#oftabs').innerHTML = tabs.map(([k,l])=>`<button data-t="${k}" class="${OF.tab===k?'on':''}">${l}</button>`).join('');
  $('#oftabs').querySelectorAll('[data-t]').forEach(b => b.onclick = () => { OF.tab = b.dataset.t; oficina(false); });
  const last = ofLatest('comercial'); $('#oflast').textContent = OF.busy ? 'Trabajando…' : last ? 'Último informe: '+fmtDT(last.created_at)+(last.trigger==='automatico'?' (automático)':'') : 'Todavía no hay informes';
  if(OF.scene?.update) OF.scene.update(ofStates()); else ofScene2D();
  ({tablero:ofTablero, bandeja:ofBandeja, stock:ofStockTab, clientes:ofClientesTab, historial:ofHistorial, registro:ofRegistro})[OF.tab]($('#body'));
}
async function ofScene(){
  const el = $('#ofscene'); if(!el) return;
  if(OF.scene?.destroy) { OF.scene.destroy(); OF.scene = null; }
  if(use3D()){ OF.mounting = true; el.style.height = ''; el.style.background = '';
    try { const sc = await Office3D.mount(el, {onPick: ofPick}); OF.mounting = false; if(!el.isConnected){ sc.destroy(); return; } el.style.height = ''; OF.scene = sc; sc.update(ofStates()); return; }
    catch(e){ console.warn('3D no disponible', e); OF.scene = null; OF.mounting = false; } }
  ofScene2D();
}
function ofScene2D(){
  const el = $('#ofscene'); if(!el || OF.scene || OF.mounting) return; el.style.height = 'auto'; el.style.background = 'none';
  const st = ofStates(), S2 = window.Office3D?.STATE || {};
  const card = (k, ini, cls='') => { const x = st[k], info = S2[x.estado] || {label:x.estado, color:'#888'};
    return `<button data-k="${k}" class="${cls}"><span class="av" style="${k==='stock'?'background:#f26a10':k==='comercial'?'background:#fff;color:#161616;border:2px solid #161616':''}">${ini}</span><b>${esc(AG[k])}</b><span class="ofst" style="--c:${info.color}">${esc(x.texto||info.label)}</span></button>`; };
  el.innerHTML = `<div class="of2d">${card('jefa','C','boss')}${card('stock','D')}${card('clientes','A')}${card('comercial','E')}</div>`;
  el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => ofPick(b.dataset.k));
}
function ofPick(k){ if(k==='jefa'){ OF.tab='bandeja'; oficina(false); $('#oftabs')?.scrollIntoView({behavior:'smooth'}); return; }
  if(k==='comercial'){ OF.tab='bandeja'; oficina(false); $('#oftabs')?.scrollIntoView({behavior:'smooth'}); return; }
  ofReportModal(k); }
async function ofRun(){
  if(OF.busy) return; OF.busy = true; oficina(false); $('#ofrun').disabled = true;
  try { await DB.rpc('office_run_now', {}); await ofLoad(); status('Los agentes terminaron: '+ofPending().length+' propuestas para revisar'); OF.tab = ofPending().length ? 'bandeja' : 'tablero'; }
  catch(e){ status('No pudieron trabajar: '+e.message, 8000); }
  OF.busy = false; if($('#ofrun')) $('#ofrun').disabled = false; oficina(false);
}
const ofList = (arr, fn, empty='Nada para mostrar.') => arr?.length ? `<div class="scroll"><table class="stack">${fn.head}<tbody>${arr.map(fn.row).join('')}</tbody></table></div>` : `<p class="mut">${empty}</p>`;
function ofTablero(b){
  const s = ofLatest('stock')?.data, c = ofLatest('clientes')?.data, pend = ofPending();
  const week = Date.now() - 7*864e5, appr = OF.log.filter(l => l.action==='aprobada' && Date.parse(l.created_at) > week);
  if(!s){ b.innerHTML = '<div class="empty">Todavía no hay informes. Tocá <b>Que trabajen ahora</b> para que los agentes analicen stock y clientes.</div>'; return; }
  b.innerHTML = `<div class="kpis"><div class="kpi hi"><b>${pend.length}</b><span>Propuestas pendientes</span></div>
    <div class="kpi"><b class="${s.resumen.sinStockConVentas?'red':''}">${s.resumen.sinStockConVentas}</b><span>Sin stock y con ventas</span></div>
    <div class="kpi"><b>${s.resumen.stockBajo}</b><span>Con stock bajo</span></div>
    <div class="kpi"><b>${(c?.resumen.bloqueados||0)+(c?.resumen.cercaBloqueo||0)+(c?.resumen.deudaVencida||0)}</b><span>Clientes con deuda en riesgo</span></div>
    <div class="kpi"><b>${appr.length}</b><span>Acciones aprobadas en la semana</span></div></div>
    <h2>Alertas de stock del día</h2>${ofList((s.urgentes||[]).slice(0,8), {head:'<thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Vendidas 30 días</th><th>Motivo</th></tr></thead>', row:u=>`<tr><td>${esc(u.name)}</td><td class="n">${u.stock}</td><td class="n">${u.vendidas}</td><td>${esc(u.motivo)}</td></tr>`}, 'Sin alertas de stock.')}
    ${(s.urgentes||[]).length>8?`<p class="mut">Y ${s.urgentes.length-8} más en la pestaña Depósito.</p>`:''}
    <h2>Clientes en riesgo</h2>${ofList((c?.riesgo||[]).slice(0,8), {head:'<thead><tr><th>Cliente</th><th>Motivo</th><th class="n">Saldo</th></tr></thead>', row:r=>`<tr><td>${esc(r.name)}</td><td>${(r.motivos||[]).map(esc).join(' · ')}</td><td class="n">${money(r.saldo)}</td></tr>`}, 'Ningún cliente en riesgo.')}
    <h2>Propuestas pendientes</h2>${pend.length ? pend.slice(0,5).map(p=>`<p><span class="tag ${PRIO[p.priority]}">${p.priority}</span> ${esc(p.data.titulo)}</p>`).join('')+'<button id="gob">Ir a la bandeja</button>' : '<p class="mut">No hay propuestas pendientes.</p>'}
    <h2>Aprobadas en los últimos 7 días</h2>${ofList(appr, {head:'<thead><tr><th>Fecha</th><th>Acción</th><th>Aprobó</th><th>Resultado esperado</th></tr></thead>', row:l=>`<tr><td>${fmtDT(l.created_at)}</td><td>${esc(l.data?.titulo)}</td><td>${esc(l.by_user)}</td><td>${esc(l.data?.esperado)}</td></tr>`}, 'Todavía no se aprobó nada esta semana.')}`;
  if($('#gob')) $('#gob').onclick = () => { OF.tab='bandeja'; oficina(false); };
}
function ofPropCard(p, actions){
  const a = p.data.afectados || {}, d = p.data.descuento;
  const cls = (a.clientes||[]).map(c=>esc(c.name)).join(', '), arts = (a.articulos||[]).map(x=>esc(x.name)+(x.sugerido?` (pedir ${x.sugerido})`:'')).join(', ');
  const hist = (p.data.historial||[]).map(h=>`<div class="mut">v${h.version}: ${esc(h.comentario)} (${esc(h.por)}, ${fmtDT(h.fecha)})</div>`).join('');
  const msgs = (p.data.mensajes||[]).map((m,i)=>{ const ph = String(m.telefono||'').replace(/\D/g,''); const wa = ph ? 'https://wa.me/'+(ph.startsWith('54')?ph:'549'+ph.replace(/^0/,''))+'?text='+encodeURIComponent(m.texto) : '';
    return `<div class="msg"><b>Para ${esc(m.para)}${m.telefono?' · '+esc(m.telefono):''}</b>\n${esc(m.texto)}</div><div class="row"><button class="s" data-copy="${p.id}|${i}">Copiar mensaje</button>${wa?`<a class="s" href="${esc(wa)}" target="_blank" rel="noopener" style="font-size:14px">Abrir en WhatsApp (no se envía solo)</a>`:''}</div>`; }).join('');
  return `<div class="pcard"><div class="row"><span class="tag ${PRIO[p.priority]}">Prioridad ${p.priority}</span><span class="tag">${esc(KIND[p.kind]||p.kind)}</span>${p.version>1?`<span class="tag or">Versión ${p.version}</span>`:''}<span class="mut">${fmtDT(p.created_at)}</span></div>
    <h4>${esc(p.data.titulo)}</h4><dl><dt>Objetivo</dt><dd>${esc(p.data.objetivo)}</dd>${cls?`<dt>Clientes</dt><dd>${cls}</dd>`:''}${arts?`<dt>Artículos</dt><dd>${arts}</dd>`:''}
    <dt>Acción</dt><dd>${esc(p.data.accion)}</dd><dt>Impacto</dt><dd>${esc(p.data.impacto)}</dd>${d?`<dt>Descuento</dt><dd>${d.valor} % ${d.tipo==='linea'?'por línea':'total del pedido'} · motivo "${esc(d.motivo)}"</dd>`:''}</dl>
    ${hist}${msgs?`<details><summary>Mensajes listos (${p.data.mensajes.length})</summary>${msgs}</details>`:''}
    ${p.status!=='pendiente'?`<p class="mut">${esc(p.status)} por ${esc(p.decided_by||'—')} el ${fmtDT(p.decided_at)}${p.comment?' · '+esc(p.comment):''}</p>`:''}
    ${actions && p.status==='pendiente'?`<div class="acts" style="justify-content:flex-start"><button class="p" data-ap="${p.id}">Aprobar</button><button data-ch="${p.id}">Pedir cambios</button><button class="d" data-rj="${p.id}">Rechazar</button></div>`:''}</div>`;
}
function ofBindCards(b){
  b.querySelectorAll('[data-copy]').forEach(x => x.onclick = async () => { const [id,i] = x.dataset.copy.split('|'); const p = OF.proposals.find(q=>q.id===id); try { await navigator.clipboard.writeText(p.data.mensajes[+i].texto); status('Mensaje copiado'); } catch(_){ status('No se pudo copiar: seleccioná el texto a mano'); } });
  b.querySelectorAll('[data-ap]').forEach(x => x.onclick = () => ofDecide(x.dataset.ap, 'aprobar'));
  b.querySelectorAll('[data-rj]').forEach(x => x.onclick = () => ofDecide(x.dataset.rj, 'rechazar'));
  b.querySelectorAll('[data-ch]').forEach(x => x.onclick = () => ofChanges(x.dataset.ch));
}
function ofBandeja(b){
  const pend = ofPending().sort((x,y)=>({alta:0,media:1,baja:2}[x.priority]-{alta:0,media:1,baja:2}[y.priority]));
  const recent = OF.proposals.filter(p => !['pendiente','reemplazada'].includes(p.status)).slice(0,10);
  b.innerHTML = (pend.length ? pend.map(p=>ofPropCard(p,true)).join('') : '<div class="empty">No hay propuestas pendientes de aprobación.</div>') +
    (recent.length ? `<h2>Decididas recientemente</h2>${recent.map(p=>ofPropCard(p,false)).join('')}` : '');
  ofBindCards(b);
}
async function ofDecide(id, action){
  const p = OF.proposals.find(q=>q.id===id); let comment = null;
  if(action==='rechazar'){ comment = await askText('Motivo del rechazo de "'+p.data.titulo+'"'); if(!comment) return; }
  else if(!await ask('¿Aprobar "'+p.data.titulo+'"? Queda en el registro. No cambia stock, precios, pedidos ni clientes: si lleva descuento, aparece como sugerencia al confirmar pedidos de esos clientes.')) return;
  try { await DB.rpc('office_decide', {p_id:id, p_action:action, p_comment:comment, p_changes:null}); await ofLoad(); status(action==='aprobar'?'Propuesta aprobada':'Propuesta rechazada'); oficina(false); }
  catch(e){ status(e.message, 7000); }
}
function ofChanges(id){
  const p = OF.proposals.find(q=>q.id===id), d = p.data.descuento;
  openModal(`<h3>Pedir cambios · ${esc(p.data.titulo)}</h3><label>Comentario para el agente<input id="chc" placeholder="Qué querés que cambie"></label>
    <div class="grid" style="margin-top:12px"><label>Prioridad<select id="chp">${['alta','media','baja'].map(x=>`<option ${p.priority===x?'selected':''}>${x}</option>`).join('')}</select></label>
    ${d?`<label>Descuento %<input id="chd" type="number" min="0" max="100" step="0.5" value="${d.valor}"></label>`:''}</div>
    ${(p.data.mensajes||[]).map((m,i)=>`<label style="margin-top:12px">Mensaje para ${esc(m.para)}<textarea data-m="${i}" rows="3">${esc(m.texto)}</textarea></label>`).join('')}
    <p class="mut">El agente devuelve una versión nueva con estos cambios a la bandeja.</p><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Enviar cambios</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const comment = $('#chc').value.trim(); if(!comment) return status('Escribí el comentario');
    const changes = {priority: $('#chp').value};
    if(d){ const v = parseFloat($('#chd').value); if(!(v>=0 && v<=100)) return status('Descuento entre 0 y 100'); changes.descuento = {...d, valor:v}; }
    if(p.data.mensajes?.length){ changes.mensajes = p.data.mensajes.map((m,i)=>{ let t = document.querySelector(`[data-m="${i}"]`).value; if(d && changes.descuento.valor!==d.valor) t = t.split(d.valor+'%').join(changes.descuento.valor+'%'); return {...m, texto:t}; }); }
    try { await DB.rpc('office_decide', {p_id:id, p_action:'cambios', p_comment:comment, p_changes:changes}); await ofLoad(); closeModal(); status('Cambios enviados: hay una versión nueva en la bandeja'); OF.tab='bandeja'; oficina(false); }
    catch(e){ status(e.message, 7000); } };
}
function ofStockTab(b){
  const r = ofLatest('stock'); if(!r){ b.innerHTML = '<p class="mut">Sin informes del Encargado de Depósito.</p>'; return; } const s = r.data;
  b.innerHTML = `<p class="mut">Informe del ${fmtDT(r.created_at)} · promedio de ventas de los últimos ${s.ventanaDias} días · reposición para ${s.coberturaObjetivo} días</p>
    <div class="kpis"><div class="kpi"><b>${s.resumen.sinStock}</b><span>Sin stock</span></div><div class="kpi"><b>${s.resumen.stockBajo}</b><span>Stock bajo (≤ mínimo)</span></div><div class="kpi"><b>${s.resumen.inmovilizados}</b><span>Sin venta en ${s.sinMovimientoDias} días · ${money(s.resumen.valorInmovilizado)}</span></div><div class="kpi"><b>${s.resumen.ventaRapida}</b><span>Venta rápida (menos de ${s.rapidoCoberturaDias} días)</span></div></div>
    <h2>1. Alertas urgentes</h2>${ofList(s.urgentes, {head:'<thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Mínimo</th><th class="n">Vendidas</th><th class="n">Cobertura</th><th>Motivo</th></tr></thead>', row:u=>`<tr><td>${esc(u.name)}</td><td class="n">${u.stock}</td><td class="n">${u.minimo}</td><td class="n">${u.vendidas}</td><td class="n">${u.cobertura!=null?u.cobertura+' días':'—'}</td><td>${esc(u.motivo)}</td></tr>`}, 'Sin alertas.')}
    <h2>2. Reposición sugerida</h2>${ofList(s.reposicion, {head:'<thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Venta diaria</th><th class="n">Cobertura</th><th class="n">Pedir</th></tr></thead>', row:u=>`<tr><td>${esc(u.name)}</td><td class="n">${u.stock}</td><td class="n">${u.promedioDiario}</td><td class="n">${u.cobertura!=null?u.cobertura+' días':'—'}</td><td class="n"><b>${u.sugerido}</b></td></tr>`}, 'No hace falta reponer.')}
    <h2>3. Artículos inmovilizados</h2>${ofList(s.inmovilizados, {head:'<thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Valor</th><th>Última venta</th></tr></thead>', row:u=>`<tr><td>${esc(u.name)}</td><td class="n">${u.stock}</td><td class="n">${money(u.valor)}</td><td>${u.ultimaVenta?fmtD(u.ultimaVenta):'Nunca'}</td></tr>`}, 'No hay artículos inmovilizados.')}
    <h2>Venta rápida</h2>${ofList(s.ventaRapida, {head:'<thead><tr><th>Artículo</th><th class="n">Stock</th><th class="n">Vendidas</th><th class="n">Cobertura</th></tr></thead>', row:u=>`<tr><td>${esc(u.name)}</td><td class="n">${u.stock}</td><td class="n">${u.vendidas}</td><td class="n">${u.cobertura} días</td></tr>`})}`;
}
function ofClientesTab(b){
  const r = ofLatest('clientes'); if(!r){ b.innerHTML = '<p class="mut">Sin informes del Analista de Clientes.</p>'; return; } const c = r.data, R = c.resumen;
  const var30 = R.ventas30Anterior ? Math.round((R.ventas30/R.ventas30Anterior-1)*100) : null;
  const sem = c.vendedores?.semanal||[], mes = c.vendedores?.mensual||[];
  b.innerHTML = `<p class="mut">Informe del ${fmtDT(r.created_at)}</p>
    <div class="kpis"><div class="kpi hi"><b>${money(R.ventas30)}</b><span>Ventas últimos 30 días${var30!=null?` (${var30>0?'+':''}${var30} % vs. 30 días anteriores)`:''}</span></div><div class="kpi"><b>${money(Math.round(R.ticket30||0))}</b><span>Ticket promedio</span></div><div class="kpi"><b>${R.activos30}</b><span>Clientes que compraron en 30 días</span></div><div class="kpi"><b>${R.inactivos+R.bajaFrecuencia}</b><span>Inactivos o con menos frecuencia</span></div></div>
    <h2>Ranking de clientes (90 días)</h2>${ofList(c.ranking, {head:'<thead><tr><th>#</th><th>Cliente</th><th>Vendedor</th><th class="n">Ventas 90 días</th><th class="n">Pedidos</th><th class="n">Ticket</th><th>Más compra</th></tr></thead>', row:(x)=>`<tr><td>${c.ranking.indexOf(x)+1}</td><td>${esc(x.name)}</td><td>${esc(sellerName(x.vendedor))}</td><td class="n">${money(x.ventas90)}</td><td class="n">${x.pedidos}</td><td class="n">${money(x.ticket)}</td><td>${(x.top||[]).map(t=>esc(t.name)).join(', ')}</td></tr>`})}
    <h2>Clientes en riesgo</h2>${ofList(c.riesgo, {head:'<thead><tr><th>Cliente</th><th>Vendedor</th><th>Motivo</th><th class="n">Saldo</th></tr></thead>', row:x=>`<tr><td>${esc(x.name)}</td><td>${esc(sellerName(x.vendedor))}</td><td>${(x.motivos||[]).map(esc).join(' · ')}</td><td class="n">${money(x.saldo)}</td></tr>`}, 'Ningún cliente en riesgo.')}
    <h2>Oportunidades</h2>${ofList(c.oportunidades, {head:'<thead><tr><th>Cliente</th><th>Compra</th><th>Nunca compró</th><th>Sugerido</th></tr></thead>', row:x=>`<tr><td>${esc(x.name)}</td><td>${(x.compra||[]).map(esc).join(', ')}</td><td>${esc(x.noCompra)}</td><td>${esc(x.sugerido?.name)}</td></tr>`}, 'Sin oportunidades detectadas.')}
    <h2>Ventas por vendedor · semanal</h2>${ofList(sem, {head:'<thead><tr><th>Semana del</th><th>Vendedor</th><th class="n">Pedidos</th><th class="n">Total</th></tr></thead>', row:x=>`<tr><td>${esc(x.semana.slice(8,10)+'/'+x.semana.slice(5,7))}</td><td>${esc(sellerName(x.vendedor))}</td><td class="n">${x.pedidos}</td><td class="n">${money(x.total)}</td></tr>`})}
    <h2>Ventas por vendedor · mensual</h2>${ofList(mes, {head:'<thead><tr><th>Mes</th><th>Vendedor</th><th class="n">Pedidos</th><th class="n">Total</th></tr></thead>', row:x=>`<tr><td>${esc(x.mes)}</td><td>${esc(sellerName(x.vendedor))}</td><td class="n">${x.pedidos}</td><td class="n">${money(x.total)}</td></tr>`})}`;
}
function ofReportModal(k){
  openModal(`<h3>${esc(AG[k])}</h3><div id="ofrm"></div><div class="acts"><button id="cl">Cerrar</button></div>`);
  (k==='stock'?ofStockTab:ofClientesTab)($('#ofrm')); $('#cl').onclick = closeModal;
}
function ofMetrics(run){ const rs = OF.reports.filter(r=>r.run_id===run); const s = rs.find(r=>r.agent==='stock')?.data?.resumen||{}, c = rs.find(r=>r.agent==='clientes')?.data?.resumen||{}, m = rs.find(r=>r.agent==='comercial')?.data||{};
  return {'Sin stock con ventas':s.sinStockConVentas, 'Stock bajo':s.stockBajo, 'Inmovilizados':s.inmovilizados, 'Valor inmovilizado':s.valorInmovilizado, 'Ventas 30 días':c.ventas30, 'Clientes activos 30 días':c.activos30, 'Clientes con deuda en riesgo':(c.bloqueados||0)+(c.cercaBloqueo||0)+(c.deudaVencida||0), 'Propuestas':m.propuestas}; }
function ofHistorial(b){
  const runs = OF.reports.filter(r=>r.agent==='comercial');
  if(!runs.length){ b.innerHTML = '<p class="mut">Todavía no hay informes guardados.</p>'; return; }
  const cur = runs[0], prev = runs.find(r => Date.parse(cur.created_at) - Date.parse(r.created_at) >= 6.5*864e5);
  const A = ofMetrics(cur.run_id), B = prev ? ofMetrics(prev.run_id) : null;
  const good = {'Ventas 30 días':1, 'Clientes activos 30 días':1};
  const fmt = (k,v) => v==null ? '—' : /Valor|Ventas/.test(k) ? money(v) : v;
  b.innerHTML = `<p class="mut">${B?`Último informe (${fmtDT(cur.created_at)}) contra el de hace una semana (${fmtDT(prev.created_at)}).`:'Cuando haya un informe de hace 7 días o más, acá vas a ver la comparación. Se guardan los últimos 70 días.'}</p>
    <div class="scroll"><table><thead><tr><th>Indicador</th><th class="n">Ahora</th>${B?'<th class="n">Hace una semana</th><th class="n">Cambio</th>':''}</tr></thead><tbody>${Object.keys(A).map(k=>{ const a=A[k], p=B?.[k]; const d = (a!=null&&p!=null)? a-p : null;
      const cls = d==null||d===0 ? '' : ((d>0) === !!good[k] ? 'dn' : 'up');
      return `<tr><td>${k}</td><td class="n">${fmt(k,a)}</td>${B?`<td class="n">${fmt(k,p)}</td><td class="n"><span class="cmp ${cls}">${d==null?'—':(d>0?'+':'')+(/Valor|Ventas/.test(k)?money(d):d)}</span></td>`:''}</tr>`; }).join('')}</tbody></table></div>
    <h2>Informes guardados</h2>${ofList(runs, {head:'<thead><tr><th>Fecha</th><th>Origen</th><th class="n">Propuestas</th></tr></thead>', row:r=>`<tr><td>${fmtDT(r.created_at)}</td><td>${r.trigger==='automatico'?'Automático':'Manual'}</td><td class="n">${r.data.propuestas??'—'}</td></tr>`})}`;
}
function ofRegistro(b){
  const N = {aprobada:'Aprobada', rechazada:'Rechazada', cambios:'Cambios pedidos', aplicada:'Aplicada en la app'};
  b.innerHTML = `<p class="mut">Todas las decisiones sobre propuestas, con fecha, quién decidió y el resultado esperado.</p>`+ofList(OF.log, {head:'<thead><tr><th>Fecha</th><th>Decisión</th><th>Propuesta</th><th>Quién</th><th>Comentario / resultado esperado</th></tr></thead>',
    row:l=>`<tr><td>${fmtDT(l.created_at)}</td><td>${esc(N[l.action]||l.action)}</td><td>${esc(l.data?.titulo||'')}${l.data?.numero?` · remito N° ${num(l.data.numero)}`:''}</td><td>${esc(l.by_user)}</td><td>${esc([l.comment, l.data?.esperado].filter(Boolean).join(' · '))}</td></tr>`}, 'Todavía no hay decisiones registradas.');
}
function ofConfig(){
  const s = OF.settings || {}, au = s.autoRun || {enabled:false, hour:7};
  const F = [['sinMovimientoDias','Días sin venta para considerar inmovilizado'],['ventanaVentasDias','Días para calcular el promedio de ventas'],['coberturaObjetivo','Días de venta a cubrir al reponer'],['rapidoCoberturaDias','Venta rápida si quedan menos de N días'],['clienteInactivoDias','Cliente inactivo si no compra en N días'],['descuentoReactivacion','% sugerido para reactivar clientes'],['descuentoInmovilizado','% sugerido para mover inmovilizados']];
  openModal(`<h3>Configuración de la oficina</h3><p class="mut">El umbral de stock bajo de cada artículo es su <b>stock mínimo</b> (se cambia en Stock → Editar).</p>
    <div class="grid">${F.map(([k,l])=>`<label>${l}<input type="number" min="0" id="of_${k}" value="${s[k]??''}"></label>`).join('')}</div>
    <h2>Ejecución automática</h2><div class="grid"><label>Que trabajen solos todos los días<select id="of_auto"><option value="0" ${au.enabled?'':'selected'}>No, solo cuando pido</option><option value="1" ${au.enabled?'selected':''}>Sí</option></select></label>
    <label>Hora (Argentina)<select id="of_hour">${Array.from({length:24},(_,h)=>`<option value="${h}" ${au.hour===h?'selected':''}>${String(h).padStart(2,'0')}:00</option>`).join('')}</select></label></div>
    <div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
  $('#cx').onclick = closeModal;
  $('#sv').onclick = async () => { const data = {...s}; for(const [k] of F){ const v = parseInt($('#of_'+k).value); if(!(v>=0)) return status('Revisá los números'); data[k] = v; }
    try { await DB.updateRow('office_settings', 'settings', {data}); const en = $('#of_auto').value==='1', h = parseInt($('#of_hour').value);
      if(en !== !!au.enabled || h !== au.hour) await DB.rpc('office_set_auto', {p_enabled:en, p_hour:h});
      await ofLoad(); closeModal(); status('Configuración guardada'+(en?` · trabajan solos todos los días a las ${String(h).padStart(2,'0')}:00`:'')); } catch(e){ status('No se pudo guardar: '+e.message, 7000); } };
}

// ---------- USUARIOS (solo la dueña) ----------
let USERS_LIST = null;
async function usuarios(full){
  const b = shell('Usuarios y permisos', '<button class="p" id="un">Nuevo usuario</button>', full);
  if(full){ $('#un').onclick = () => userEditor(); USERS_LIST = null; }
  if(!USERS_LIST){ b.innerHTML = '<p class="mut">Cargando usuarios…</p>'; try { USERS_LIST = (await DB.adminUsers({action:'list'})).users; } catch(e){ b.innerHTML = `<div class="warn r">${esc(e.message)}</div>`; return; } }
  b.innerHTML = `<div class="warn"><b>Dueña</b>: todo, incluidos los usuarios. <b>Administrador</b>: todo menos usuarios. <b>Vendedor</b>: ve stock, carga clientes y pedidos, ve solo sus pedidos y su comisión; no confirma remitos ni toca stock, precios ni cobros.</div>
  <div class="scroll"><table class="stack"><thead><tr><th>Nombre</th><th>Usuario</th><th>Permiso</th><th>Vendedor (comisiones)</th><th>Estado</th><th></th></tr></thead><tbody>${USERS_LIST.map(u=>`<tr><td><b>${esc(u.name)}</b>${u.id===PROFILE.id?' <span class="tag or">Vos</span>':''}</td><td>${esc(u.username)}</td><td>${esc(ROLE_NAMES[u.role]||u.role)}</td><td>${esc(u.seller_id?sellerName(u.seller_id):'—')}</td><td>${u.active?'<span class="tag grn">Activo</span>':'<span class="tag red">Desactivado</span>'}</td><td><button class="s" data-u="${esc(u.id)}">Editar</button></td></tr>`).join('')}</tbody></table></div>`;
  b.querySelectorAll('[data-u]').forEach(x => x.onclick = () => userEditor(USERS_LIST.find(u=>u.id===x.dataset.u)));
}
function userEditor(u){
  const isNew = !u; u = u || {name:'', username:'', role:'vendedor', seller_id:'', active:true};
  const opts = (v) => sellers().map(s=>`<option value="${esc(s.id)}" ${v===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  openModal(`<h3>${isNew?'Nuevo usuario':'Editar '+esc(u.name)}</h3><div class="grid">
   <label>Nombre<input id="u_name" value="${esc(u.name)}"></label>
   <label>Usuario para entrar<input id="u_user" value="${esc(u.username)}" ${isNew?'':'disabled'} autocapitalize="none" placeholder="ej.: pedro"></label>
   <label>Permiso<select id="u_role">${Object.entries(ROLE_NAMES).map(([k,v])=>`<option value="${k}" ${u.role===k?'selected':''}>${v}</option>`).join('')}</select></label>
   <label>Vendedor para comisiones<select id="u_seller"><option value="">Ninguno</option>${opts(u.seller_id)}</select></label>
   ${isNew?'<label>Contraseña inicial (mínimo 8)<input id="u_pw" type="password" autocomplete="new-password"></label>':''}</div>
   ${isNew?'<p class="mut">Pasale el usuario y la contraseña a la persona; después puede cambiarla desde Ajustes.</p>':''}
   <div class="acts">${isNew?'':`<button id="u_pass" style="margin-inline-end:auto">Nueva contraseña</button><button id="u_act" class="${u.active?'d':''}">${u.active?'Desactivar':'Reactivar'}</button>`}<button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
  $('#cx').onclick = closeModal;
  const done = async (msg) => { status(msg); USERS_LIST = null; closeModal(); if(view==='usuarios') usuarios(false); };
  $('#sv').onclick = async () => { $('#sv').disabled = true;
    try { const body = {name:$('#u_name').value.trim(), role:$('#u_role').value, seller_id:$('#u_seller').value};
      if(isNew) await DB.adminUsers({action:'create', username:$('#u_user').value.trim(), password:$('#u_pw').value, ...body});
      else await DB.adminUsers({action:'update', id:u.id, ...body});
      await done(isNew?'Usuario creado':'Usuario actualizado'); } catch(e){ status(e.message, 7000); $('#sv').disabled = false; } };
  if($('#u_act')) $('#u_act').onclick = async () => { if(u.active && !await ask(`¿Desactivar a ${u.name}? No va a poder entrar hasta que lo reactives. Sus pedidos quedan.`)) return;
    try { await DB.adminUsers({action:'update', id:u.id, active:!u.active}); await done(u.active?'Usuario desactivado':'Usuario reactivado'); } catch(e){ status(e.message, 7000); } };
  if($('#u_pass')) $('#u_pass').onclick = () => {
    openModal(`<h3>Nueva contraseña para ${esc(u.name)}</h3><label>Contraseña (mínimo 8)<input id="u_np" type="password" autocomplete="new-password"></label><div class="acts"><button id="cx">Cancelar</button><button class="p" id="sv">Guardar</button></div>`);
    $('#cx').onclick = closeModal;
    $('#sv').onclick = async () => { try { await DB.adminUsers({action:'password', id:u.id, password:$('#u_np').value}); await done('Contraseña cambiada'); } catch(e){ status(e.message, 7000); } }; };
}

// ===== Modales y diálogos =====
function openModal(html){ $('#mbox').innerHTML = html; $('#modal').style.display='block'; $('#modal').scrollTop=0; setTimeout(()=>$('#mbox').querySelector('input:not([disabled]),select,button')?.focus(),30); }
function closeModal(){ $('#modal').style.display='none'; $('#mbox').innerHTML=''; rerender(); }
$('#modal').addEventListener('click', e => { if(e.target.id==='modal') closeModal(); });
addEventListener('keydown', e => { if(e.key==='Escape' && $('#modal').style.display==='block' && !document.querySelector('#dlg')) closeModal(); });
function dialog(msg, withText){ return new Promise(res => { const d=document.createElement('div'); d.id='dlg'; d.style.cssText='position:fixed;inset:0;background:rgb(0 0 0/.5);z-index:40;display:grid;place-items:center;padding:16px';
  d.innerHTML=`<div style="background:var(--bg);max-width:480px;width:100%;border-radius:12px;padding:20px;border-top:6px solid var(--or)"><p style="margin-top:0">${esc(msg)}</p>${withText?'<input id="dlt" placeholder="Escribí el motivo">':''}<div class="acts"><button id="dln">Volver</button><button class="p" id="dly">Aceptar</button></div></div>`;
  document.body.append(d); const t=d.querySelector('#dlt'); (t||d.querySelector('#dly')).focus();
  const end=v=>{d.remove();res(v);}; d.querySelector('#dln').onclick=()=>end(withText?'':false); d.querySelector('#dly').onclick=()=>{ if(withText){ const v=t.value.trim(); if(!v){t.focus();return;} end(v);} else end(true); }; }); }
const ask = m => dialog(m,false), askText = m => dialog(m,true);
function save(filename, text, type){ try { const url = URL.createObjectURL(new Blob([text],{type})); const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 4000); } catch(e){ status('No se pudo descargar'); } }

// ===== Datos y arranque =====
async function loadData(){
  const res = await Promise.all(COLS.map(c => DB.loadAll(c)));
  COLS.forEach((c,i) => { S[c] = {}; res[i].forEach(r => S[c][r.id] = {...r.data, id: r.data?.id || r.id}); });
  if(!S.meta.settings) S.meta.settings = {};
  if(!isAdmin()) await loadSummary();
  if(me().owner) await ofLoadApproved();
}
async function loadSummary(){ try { const rows = await DB.rpc('account_summary', {}); SUMMARY = {}; rows.forEach(r => SUMMARY[r.client] = r); } catch(_){} }
let sumT = null; const summarySoon = () => { if(isAdmin()) return; clearTimeout(sumT); sumT = setTimeout(async()=>{ await loadSummary(); rerender(); }, 800); };
async function reloadProducts(){ const rows = await DB.loadAll('products'); S.products = {}; rows.forEach(r => S.products[r.id] = {...r.data, id:r.id}); }

function showLogin(msg){
  PROFILE = null; $('#nav').style.display = 'none'; $('#who').innerHTML = '';
  $('#main').innerHTML = `<section style="max-width:420px;margin:6vh auto"><img src="${window.DOSBE_LOGO}" alt="Dos-Be · Luro y Suárez, Mar del Plata" width="150" height="150" style="display:block;margin:0 auto 18px"><h1>Ingresar</h1>
   <form id="lg"><label>Usuario<input id="lu" autocomplete="username" autocapitalize="none" required></label>
   <label style="margin-top:12px">Contraseña<input id="lp" type="password" autocomplete="current-password" required></label>
   <div class="acts" style="justify-content:stretch"><button class="p" style="width:100%" id="lb">Entrar</button></div></form>
   <p class="red" id="le">${esc(msg||'')}</p><p class="mut">¿Olvidaste la contraseña? Pedile a la dueña que te asigne una nueva.</p></section>`;
  $('#lg').onsubmit = async e => { e.preventDefault(); $('#lb').disabled = true; $('#le').textContent = '';
    try { const ses = await DB.signIn($('#lu').value, $('#lp').value); await start(ses); } catch(err){ $('#le').textContent = err.message; $('#lb').disabled = false; } };
  setTimeout(()=>$('#lu')?.focus(), 50);
}
let started = false;
async function start(ses){
  const p = await DB.profile(ses.user.id);
  if(!p || !p.active){ await DB.signOut(); return showLogin(p ? 'Tu usuario está desactivado.' : 'Tu cuenta todavía no tiene permisos asignados. Pedíselos a la dueña.'); }
  PROFILE = p;
  $('#who').innerHTML = `<span>${esc(p.name)} · ${esc(ROLE_NAMES[p.role])}</span> <button class="s" id="cpw" style="background:#222;color:#fff;border-color:#444">Contraseña</button> <button class="s" id="lo" style="background:#222;color:#fff;border-color:#444">Salir</button>`;
  $('#cpw').onclick = changeMyPassword;
  $('#lo').onclick = async () => { await DB.signOut(); location.hash = ''; showLogin(); };
  document.querySelectorAll('#nav a').forEach(a => a.style.display = allowed(a.getAttribute('href').slice(1)) ? '' : 'none');
  $('#nav').style.display = '';
  $('#main').innerHTML = '<p class="mut">Cargando datos…</p>';
  try { await loadData(); } catch(e){ $('#main').innerHTML = `<div class="warn r">No se pudieron cargar los datos: ${esc(e.message)}</div>`; return; }
  if(!started){ started = true;
    DB.subscribe(COLS, (col, type, row, old) => { if(!PROFILE) return;
      if(type === 'DELETE'){ delete S[col][old?.id]; } else if(row){ S[col][row.id] = {...row.data, id: row.data?.id || row.id}; }
      if(['orders','payments','clients'].includes(col)) summarySoon(); rerender(); }); }
  route();
}
// Si se publicó una versión nueva, recarga sola (o avisa si hay un formulario abierto).
async function checkVersion(){ try { const r = await fetch('version.txt?t='+Date.now(), {cache:'no-store'}); if(!r.ok) return; const v = (await r.text()).trim();
  if(/^\d{12}$/.test(v) && v > APP_VERSION){ if($('#modal').style.display!=='block' && !document.querySelector('#dlg')) location.reload(); else status('Hay una versión nueva de la app: guardá lo que estás haciendo y recargá la página.', 0); } } catch(_){} }
setInterval(checkVersion, 120000); addEventListener('focus', checkVersion);
(async () => {
  checkVersion();
  try { const ses = await DB.session(); if(ses) await start(ses); else showLogin(); }
  catch(e){ showLogin('No se pudo conectar: '+e.message); }
})();
}
