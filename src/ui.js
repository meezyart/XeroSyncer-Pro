/* Files remain in memory in this browser; no uploads or transaction storage. */
(() => {
  'use strict';
  const core = window.XeroConverter;
  const $ = id => document.getElementById(id);
  let files = [], result = null, generation = 0, page = 0;
  function cell(tag, value) { const el = document.createElement(tag); el.textContent = value; return el; }
  function table(target, headings, data) {
    target.replaceChildren();
    const head = document.createElement('thead'), hr = document.createElement('tr');
    for (const heading of headings) { const th = cell('th', heading); th.scope = 'col'; hr.append(th); }
    head.append(hr); target.append(head);
    const body = document.createElement('tbody');
    for (const values of data) { const tr = document.createElement('tr'); for (const value of values) tr.append(cell('td', value)); body.append(tr); }
    target.append(body);
  }
  function preview() {
    const rows = result ? result.rows.filter(r => !$('feesOnly').checked || r['Transaction Type'] === 'Fee') : [];
    const lastPage = Math.max(0, Math.ceil(rows.length / 50) - 1); page = Math.min(page, lastPage);
    table($('preview'), core.COLUMNS, rows.slice(page * 50, page * 50 + 50).map(r => core.COLUMNS.map(c => r[c])));
    $('pageInfo').textContent = `${rows.length ? page * 50 + 1 : 0}–${Math.min(page * 50 + 50, rows.length)} of ${rows.length} rows`;
    $('previous').disabled = page === 0; $('next').disabled = page === lastPage;
  }
  function render() {
    result = core.convert(files, { confirmUnifiedPieces: $('ownAccount').checked }); page = 0;
    $('results').hidden = false;
    const feeCount = result.reports.reduce((n, r) => n + r.feeCount, 0);
    const feeCents = result.reports.reduce((n, r) => n + r.feeCents, 0);
    $('fileCount').textContent = files.length;
    $('rowCount').textContent = result.rows.length;
    $('feeCount').textContent = feeCount;
    $('feeTotal').textContent = '$' + (feeCents / 100).toFixed(2);
    table($('reports'), ['File', 'Platform', 'Transactions', 'Fee field', 'Fee rows', 'Fee total', 'Zero / status / duplicate skips'], result.reports.map(r => [r.name, r.platform || 'Unknown', r.transactions, r.feeField || 'Not found', r.feeCount, '$' + (r.feeCents / 100).toFixed(2), `${r.zero} / ${r.status} / ${r.duplicates}`]));
    $('issues').replaceChildren();
    for (const error of result.errors) $('issues').append(cell('li', error));
    $('errorBox').hidden = !result.errors.length;
    $('warnings').replaceChildren();
    for (const r of result.reports) for (const warning of r.warnings) $('warnings').append(cell('li', r.name + ': ' + warning));
    $('warningBox').hidden = !$('warnings').children.length;
    $('download').disabled = !!result.errors.length || !result.rows.length;
    $('downloadFees').disabled = !!result.errors.length || !feeCount;
    $('status').textContent = result.errors.length ? `Review ${result.errors.length} error(s). Downloads are blocked until all files are valid.` : `${files.length} file(s) converted. Review the platform and fee totals below.`;
    preview();
  }
  async function readFiles(selected) {
    const run = ++generation;
    files = []; result = null;
    $('results').hidden = true; $('download').disabled = true; $('downloadFees').disabled = true;
    $('status').textContent = 'Reading files…';
    try {
      const incoming = Array.from(selected);
      if (!incoming.length) { $('status').textContent = 'No files selected.'; return; }
      if (incoming.some(f => !/\.csv$/i.test(f.name))) throw new Error('Choose CSV exports only. PDF statements are not supported.');
      if (incoming.reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024) throw new Error('Choose up to 25 MB of CSV files at a time.');
      const loaded = await Promise.all(incoming.map(async f => ({ name: f.name, text: await f.text() })));
      if (run !== generation) return;
      files = loaded; render();
    } catch (error) { if (run === generation) $('status').textContent = error.message; }
  }
  function download(rows, name) {
    if (!result || result.errors.length || !rows.length) return;
    const url = URL.createObjectURL(new Blob([core.csv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('files').addEventListener('change', e => readFiles(e.target.files));
  $('dropzone').addEventListener('dragover', e => { e.preventDefault(); $('dropzone').classList.add('dragover'); });
  $('dropzone').addEventListener('dragleave', () => $('dropzone').classList.remove('dragover'));
  $('dropzone').addEventListener('drop', e => { e.preventDefault(); $('dropzone').classList.remove('dragover'); readFiles(e.dataTransfer.files); });
  $('ownAccount').addEventListener('change', () => { if (files.length) render(); });
  $('feesOnly').addEventListener('change', () => { page = 0; preview(); });
  $('previous').addEventListener('click', () => { page--; preview(); });
  $('next').addEventListener('click', () => { page++; preview(); });
  $('download').addEventListener('click', () => download(result.rows, 'Payment_Processor_Xero.csv'));
  $('downloadFees').addEventListener('click', () => download(result.rows.filter(r => r['Transaction Type'] === 'Fee'), 'Payment_Processor_Fees_Review_Only.csv'));
  $('reset').addEventListener('click', () => { generation++; files = []; result = null; $('files').value = ''; $('results').hidden = true; $('status').textContent = ''; });
})();
