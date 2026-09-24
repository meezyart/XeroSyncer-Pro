const { test } = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/converter.js');
const venmo = { datetime: '2024-11-03T01:30:00', type: 'Payment', status: 'Complete', note: 'Hoodie order', from: 'Customer (no-email)', to: 'Unified Pieces', 'amount (total)': '+ $40.00', 'amount (fee)': '$0.86', 'amount (net)': '$39.14', id: 'fixture-v1' };
function exportFile(row, name = 'fixture.csv') { return { name, text: Object.keys(row).join(',') + '\n' + Object.values(row).map(v => '"' + v.replace(/"/g, '""') + '"').join(',') }; }
test('documented 2024 Venmo gross, actual fee and source net fields', () => {
  const { rows, errors, reports } = c.convert([exportFile(venmo)]);
  assert.deepEqual(errors, []); assert.equal(rows.length, 2);
  assert.deepEqual(Object.keys(rows[0]), c.COLUMNS);
  assert.equal(rows[0].Amount, '40.00'); assert.equal(rows[0]['Net Amount'], '39.14');
  assert.equal(rows[0].Payee, 'Customer'); assert.equal(rows[0].Description, 'Payment - Hoodie order');
  assert.equal(rows[0]['Analysis Code'], 'SH-60004 - Shoplify Venmo Clearing Account');
  assert.equal(rows[1].Amount, '-0.86'); assert.equal(rows[1]['Net Amount'], '-0.86');
  assert.equal(rows[1]['Transaction Fee'], '0.00'); assert.equal(rows[1]['Analysis Code'], '6334 - Venmo Fee');
  assert.equal(reports[0].feeCount, 1); assert.equal(reports[0].feeCents, 86);
});
test('money handles signs, spaces, commas, dollars and parentheses precisely', () => {
  for (const [value, expected] of [['+ $1,234.56',123456],['- $1,234.56',-123456],['($1,234.56)',-123456],['0.00',0],['(None)',null]]) assert.equal(c.money(value), expected);
  for (const value of ['oops', '12usd', '1,23', '++3', '3.333']) assert.throws(() => c.money(value));
});
test('positive and negative source fees always become one negative fee row', () => {
  for (const value of ['$0.86','- $0.86']) assert.equal(c.formatRow({...venmo,'amount (fee)':value},'Venmo').rows[1].Amount,'-0.86');
});
test('mixed platforms, sorted dates, separate fee codes and confirmation', () => {
  const pp = {Date:'01/02/2024',Name:'Buyer (Related to order)',Type:'Express Checkout Payment',Gross:'100',Fee:'-3',Net:'97','Transaction ID':'fixture-p1','Item Title':'Art'};
  const ca = {Date:'01/01/2024',Name:'Buyer',Amount:'50',Fee:'1',Net:'49','Transaction ID':'fixture-c1',Note:'Print'};
  const files = [exportFile(venmo),exportFile(pp,'paypal.csv'),exportFile(ca,'cash.csv')];
  const result = c.convert(files, {confirmUnifiedPieces:true});
  assert.deepEqual(result.errors, []); assert.equal(result.rows.length,6);
  assert.deepEqual(result.rows.filter(r=>r['Transaction Type']==='Fee').map(r=>r['Analysis Code']),['6334 - Cash App Fee','6334 - PayPal Fee','6334 - Venmo Fee']);
  assert.equal(result.rows[0].Date,'2024-01-01'); assert.equal(result.rows[0]['Analysis Code'],c.CODES['Cash App']);
  assert.equal(result.rows[2].Payee,'Buyer');
  assert.equal(c.convert([exportFile(pp)]).rows[0]['Analysis Code'],'');
});
test('clearing code excludes >500, COGS, outgoing, refunds, holds and transfers', () => {
  for (const override of [ {'amount (total)':'500.01'}, {note:'COGS inventory'}, {type:'Refund'}, {type:'Standard Transfer'}, {type:'Hold'}, {from:'Unified Pieces',to:'Vendor'}, {to:'Other Account'}, {type:'Adjustment'} ]) {
    assert.equal(c.formatRow({...venmo,...override},'Venmo').rows[0]['Analysis Code'],'');
  }
  assert.equal(c.formatRow({...venmo,'amount (total)':'500'},'Venmo').rows[0]['Analysis Code'],c.CODES.Venmo);
});
test('Cash App and PayPal exclusions apply even for a confirmed account', () => {
  for (const platform of ['Cash App','PayPal']) for (const [amount,type,note] of [['501','Payment',''],['-50','Payment',''],['20','Refund',''],['20','Bank Transfer',''],['20','General Currency Conversion',''],['20','Payment','COGS']]) {
    const row={date:'2024-01-01',name:'Customer',amount,gross:amount,fee:'0',net:amount,type,note,'transaction id':'fixture-1'};
    assert.equal(c.formatRow(row,platform,{confirmUnifiedPieces:true}).rows[0]['Analysis Code'],'');
  }
});
test('zero rows removed; zero gross with explicit fee keeps the fee', () => {
  assert.equal(c.formatRow({...venmo,'amount (total)':'0','amount (fee)':'0','amount (net)':'0'},'Venmo').rows.length,0);
  const result=c.formatRow({...venmo,'amount (total)':'0','amount (fee)':'1','amount (net)':'-1'},'Venmo');
  assert.equal(result.rows.length,1); assert.equal(result.rows[0].Amount,'-1.00');
});
test('net zero is preserved; missing net is derived; no fee inferred', () => {
  assert.equal(c.formatRow({...venmo,'amount (net)':'0'},'Venmo').rows[0]['Net Amount'],'0.00');
  assert.equal(c.formatRow({...venmo,'amount (net)':''},'Venmo').rows[0]['Net Amount'],'39.14');
  assert.equal(c.formatRow({...venmo,'amount (fee)':''},'Venmo').rows.length,1);
});
test('fees already represented as transactions are not duplicated', () => {
  const r=c.formatRow({...venmo,type:'Fee','amount (total)':'-0.86'},'Venmo').rows;
  assert.equal(r.length,1); assert.equal(r[0].Amount,'-0.86');
});
test('CSV quoted commas, escaped quotes, newlines, BOM and CRLF', () => {
  assert.deepEqual(c.parseCSV('\uFEFFa,b\r\n"A, B","say ""hi""\nagain"\r\n'),[['a','b'],['A, B','say "hi"\nagain']]);
  assert.throws(()=>c.parseCSV('a,b\n"bad,x')); assert.throws(()=>c.parseCSV('a,b\n"ok"bad,x'));
});
test('Venmo preamble, unnamed leading header, repeated header and balance footer', () => {
  const f=exportFile(venmo); const [h,r]=f.text.split('\n');
  const text='Venmo statement\n\n,'+h+',Ending Balance\n,'+r+',\n,'+h+',Ending Balance\n'+','.repeat(Object.keys(venmo).length+1)+'40.00';
  const result=c.convert([{name:'fixture-venmo.csv',text}]); assert.deepEqual(result.errors,[]); assert.equal(result.rows.length,2);
});
test('dates preserve statement day and reject invalid dates', () => {
  assert.equal(c.date('2024-02-29T23:45:00-08:00'),'2024-02-29'); assert.equal(c.date('2/29/2024'),'2024-02-29');
  for (const value of ['02/30/2024','13/01/2024','bad','2023-02-29']) assert.throws(()=>c.date(value));
});
test('malformed records and non-USD fail visibly', () => {
  for (const override of [{'amount (fee)':'invalid'},{datetime:'2024-02-30'},{currency:'EUR'},{id:''}]) assert.equal(c.convert([exportFile({...venmo,...override})]).errors.length,1);
  assert.equal(c.convert([{name:'bad.csv',text:'a,b\n1,2'}]).errors.length,1);
  assert.equal(c.convert([{name:'bad.csv',text:exportFile(venmo).text+',extra'}]).errors.length,1);
});
test('pending payments counted but holds retained', () => {
  assert.equal(c.convert([exportFile({...venmo,status:'Pending'})]).reports[0].status,1);
  assert.equal(c.convert([exportFile({...venmo,status:'Pending',type:'Hold'})]).rows.length,2);
});
test('exact duplicate IDs skipped; conflicting IDs block; platforms scope IDs', () => {
  const f=exportFile(venmo);const r=c.convert([f,f]); assert.equal(r.rows.length,2);assert.equal(r.reports[1].duplicates,1);
  assert.equal(c.convert([f,exportFile({...venmo,note:'different'})]).errors.length,1);
});
test('missing fee field is visible', () => {
  const row={...venmo};delete row['amount (fee)'];const r=c.convert([exportFile(row)]);
  assert.equal(r.reports[0].feeField,'');assert.match(r.reports[0].warnings[0],/No fee column/);
});
test('exact 10-column output, quoting and spreadsheet formula protection', () => {
  const r=c.convert([exportFile({...venmo,note:'=1+1',from:'=HYPERLINK("bad")'})]).rows;
  const text=c.csv(r);assert.equal(text.split('\r\n')[0],c.COLUMNS.join(','));
  const parsed=c.parseCSV(text);assert.equal(parsed[1].length,10);assert.ok(parsed[1][1].startsWith("'="));assert.equal(parsed[2][4],'-0.86');
});
