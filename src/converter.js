(function (root) {
  'use strict';
  const COLUMNS = ['Date', 'Payee', 'Description', 'Reference', 'Amount', 'Net Amount', 'Transaction Fee', 'Transaction Type', 'Check No.', 'Analysis Code'];
  const CODES = { Venmo: 'SH-60004 - Shoplify Venmo Clearing Account', 'Cash App': 'SH-60005 - Shopify Cash App Clearing Account', PayPal: 'SH-60006 - Shopify PayPal Clearing Account' };
  const key = value => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/\s+/g, ' ');
  const cleanName = value => String(value ?? '').replace(/\((?:no-email|Related to order)\)/gi, '').trim();
  const absent = value => value == null || /^(?:|\(none\)|n\/a)$/i.test(String(value).trim());
  function money(value, required = false) {
    if (absent(value)) { if (required) throw new Error('Missing transaction amount'); return null; }
    let s = String(value).trim().replace(/\u2212/g, '-');
    const parens = /^\(.*\)$/.test(s);
    if (parens) s = s.slice(1, -1);
    s = s.replace(/\$/g, '').replace(/\s/g, '');
    if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s) || (parens && /^[+-]/.test(s))) throw new Error('Invalid currency value: ' + value);
    const negative = parens || s.startsWith('-');
    const [whole, fraction = ''] = s.replace(/^[+-]/, '').replace(/,/g, '').split('.');
    const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents)) throw new Error('Amount is too large');
    return negative ? -cents : cents;
  }
  const decimal = cents => (cents / 100).toFixed(2);
  function date(value) {
    const s = String(value ?? '').trim();
    let y, m, d, match;
    if ((match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/))) [, y, m, d] = match;
    else if ((match = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T].*)?$/))) [, m, d, y] = match;
    else throw new Error('Unrecognized date (use YYYY-MM-DD or MM/DD/YYYY): ' + s);
    const check = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    if (check.getUTCFullYear() !== Number(y) || check.getUTCMonth() + 1 !== Number(m) || check.getUTCDate() !== Number(d)) throw new Error('Invalid date: ' + s);
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  // CSV parser supports quoted commas, escaped quotes, embedded newlines and CRLF.
  function parseCSV(text) {
    const rows = []; let row = [], field = '', quoted = false, closed = false;
    text = String(text).replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; } }
        else field += c;
      } else if (c === ',' || c === '\n' || c === '\r') {
        row.push(field); field = ''; closed = false;
        if (c !== ',') { rows.push(row); row = []; if (c === '\r' && text[i + 1] === '\n') i++; }
      } else if (c === '"') {
        if (field || closed) throw new Error('Unexpected quote in CSV');
        quoted = true;
      } else { if (closed) throw new Error('Unexpected text after a quoted CSV field'); field += c; }
    }
    if (quoted) throw new Error('Unclosed quoted CSV field');
    if (field || row.length || closed) { row.push(field); rows.push(row); }
    return rows;
  }
  function detectPlatform(headers) {
    const h = new Set(headers.map(key));
    const has = (...names) => names.some(n => h.has(n));
    const dated = has('date', 'datetime', 'transaction date');
    if (!dated || !has('transaction id', 'id')) return null;
    if (has('from') && has('to') && has('amount (total)', 'amount (usd)', 'amount')) return 'Venmo';
    if (has('gross') && has('fee') && has('net') && has('name', 'type')) return 'PayPal';
    if (has('amount', 'amount (usd)') && has('name', 'transaction partner', 'transaction type', 'cash app fee') && has('note', 'notes', 'fee', 'fees', 'transaction type')) return 'Cash App';
    return null;
  }
  function transactionType(raw) {
    const s = key(raw);
    if (/refund|chargeback|reversal/.test(s)) return 'Refund';
    if (/hold|release|authorization/.test(s)) return 'Hold';
    if (/transfer|withdraw|deposit|cash out|cashout|add cash|general currency conversion/.test(s)) return 'Transfer';
    if (/fee/.test(s)) return 'Fee';
    if (!s || /^(?:payment|charge|cash app payment|cash app pay|cash card|card|purchase)$/.test(s) || /payment|purchase/.test(s)) return 'Payment';
    return String(raw).trim(); // Unknown types never receive a clearing code.
  }
  function formatRow(row, platform, options = {}) {
    const get = (...names) => { for (const name of names) if (!absent(row[name])) return row[name]; return ''; };
    const type = transactionType(get('type', 'transaction type'));
    const status = key(get('status', 'state', 'payment status', 'transaction status'));
    if (/^(?:cancelled|canceled|failed|denied|declined|expired|pending|incomplete)$/.test(status) && type !== 'Hold') return { rows: [], skipped: 'status', warnings: [] };
    const currency = key(get('currency', 'currency code'));
    if (currency && currency !== 'usd') throw new Error('Only USD transactions are supported; found ' + currency.toUpperCase());
    let gross = money(get(platform === 'Venmo' ? 'amount (total)' : platform === 'PayPal' ? 'gross' : 'amount', 'amount (usd)', 'amount'), true);
    const feeRaw = get(platform === 'Venmo' ? 'amount (fee)' : 'fee', 'fee', 'fees', 'cash app fee', 'transaction fee', 'processor fee');
    const fee = Math.abs(money(feeRaw) ?? 0);
    const netRaw = get(platform === 'Venmo' ? 'amount (net)' : 'net', 'net', 'net amount', 'net amount (usd)', 'net amount ($)', 'net total', 'settled amount');
    const from = cleanName(get('from')), to = cleanName(get('to'));
    const own = name => key(name) === 'unified pieces';
    if (platform === 'Venmo' && own(from) && !own(to) && gross > 0) gross = -gross;
    const net = money(netRaw) ?? gross - fee;
    const warnings = [];
    if (absent(netRaw)) warnings.push('Net amount calculated from gross minus the explicit fee.');
    if (net !== gross - fee && type !== 'Fee') warnings.push('Source net does not equal gross minus fee; source net preserved.');
    if (!gross && !fee) {
      if (net) throw new Error('Zero gross has a nonzero net; review the source');
      return { rows: [], skipped: 'zero', warnings: [] };
    }
    const day = date(get('datetime', 'date', 'transaction date'));
    const reference = get('transaction id', 'id');
    if (!reference) throw new Error('Missing Transaction ID');
    const note = get('note', 'notes', 'item title');
    let payee = platform === 'Venmo' ? (own(from) ? to : own(to) ? from : gross < 0 ? to : from) : cleanName(get('name', 'transaction partner', 'payee', 'transaction name'));
    if (own(payee)) payee = '';
    if (!payee && type !== 'Fee') warnings.push('Counterparty name is missing; Payee left blank.');
    const cogs = /\bcogs\b|cost of goods sold/i.test([get('category'), get('type', 'transaction type'), note].join(' '));
    const inboundToOwn = platform === 'Venmo' ? own(to) && !own(from) : options.confirmUnifiedPieces === true;
    const code = type === 'Payment' && gross > 0 && gross <= 50000 && inboundToOwn && !cogs ? CODES[platform] : '';
    function output(who, description, amount, netAmount, kind, analysis) {
      return Object.fromEntries(COLUMNS.map((c, i) => [c, [day, who, description, reference, decimal(amount), decimal(netAmount), '0.00', kind, '', analysis][i]]));
    }
    const feeRow = value => output(platform, 'Fee', -Math.abs(value), -Math.abs(value), 'Fee', `6334 - ${platform} Fee`);
    if (type === 'Fee') return { rows: [feeRow(fee || gross)], warnings };
    const rows = gross ? [output(payee, type + (note ? ' - ' + note : ''), gross, net, type, code)] : [];
    if (fee) rows.push(feeRow(fee));
    return { rows, warnings };
  }
  function convert(files, options = {}) {
    const rows = [], reports = [], errors = [], seen = new Map();
    for (const file of files) {
      const report = { name: file.name, platform: '', transactions: 0, feeCount: 0, feeCents: 0, zero: 0, status: 0, duplicates: 0, warnings: [], feeField: '' };
      reports.push(report);
      try {
        const records = parseCSV(file.text);
        const headerIndex = records.findIndex(r => detectPlatform(r));
        if (headerIndex < 0) throw new Error('Unsupported or missing CSV headers');
        const headers = records[headerIndex].map(key);
        report.platform = detectPlatform(headers);
        const named = headers.filter(Boolean);
        if (new Set(named).size !== named.length) throw new Error('Duplicate column names');
        report.feeField = ['amount (fee)', 'fee', 'fees', 'cash app fee', 'transaction fee', 'processor fee'].find(h => headers.includes(h)) || '';
        if (!report.feeField) report.warnings.push('No fee column found. Fees cannot be verified and will not be inferred.');
        for (let n = headerIndex + 1; n < records.length; n++) {
          const record = records[n];
          if (record.every(v => !v.trim())) continue;
          if (record.map(key).join('|') === headers.join('|')) continue;
          const row = Object.fromEntries(headers.flatMap((h, i) => h ? [[h, (record[i] ?? '').trim()]] : []));
          const summaryFields = new Set(['beginning balance', 'ending balance', 'statement period venmo fees', 'year to date venmo fees', 'disclaimer']);
          if (report.platform === 'Venmo' && Object.entries(row).every(([h, v]) => !v || summaryFields.has(h))) continue;
          // Recognized Venmo statement summaries have no transaction ID or date.
          if (report.platform === 'Venmo' && !row.id && !row['transaction id'] && !row.datetime && !row.date && record.some(v => /^(?:beginning balance|ending balance|total fees|total amount|account statement)/i.test(v.trim()))) continue;
          try {
            if (record.length !== headers.length) throw new Error('Column count does not match the header');
            const result = formatRow(row, report.platform, options);
            if (result.skipped) { report[result.skipped]++; continue; }
            const identity = report.platform + ':' + (row['transaction id'] || row.id);
            const signature = JSON.stringify(row);
            if (seen.has(identity)) {
              if (seen.get(identity) !== signature) throw new Error('Conflicting records share the same Transaction ID');
              report.duplicates++; continue;
            }
            seen.set(identity, signature);
            report.transactions++;
            for (const warning of result.warnings) report.warnings.push(`Record ${n + 1}: ${warning}`);
            for (const output of result.rows) {
              rows.push(output);
              if (output['Transaction Type'] === 'Fee') { report.feeCount++; report.feeCents += Math.abs(money(output.Amount)); }
            }
          } catch (error) { errors.push(`${file.name}, record ${n + 1}: ${error.message}`); }
        }
      } catch (error) { errors.push(`${file.name}: ${error.message}`); }
    }
    rows.sort((a, b) => a.Date.localeCompare(b.Date));
    return { rows, reports, errors };
  }
  function csv(rows) {
    const escape = (value, column) => {
      let s = String(value ?? '');
      if (!['Amount', 'Net Amount', 'Transaction Fee'].includes(column) && /^[\s]*[=+@-]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [COLUMNS.join(','), ...rows.map(row => COLUMNS.map(c => escape(row[c], c)).join(','))].join('\r\n') + '\r\n';
  }
  const api = { COLUMNS, CODES, money, date, parseCSV, detectPlatform, transactionType, formatRow, convert, csv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XeroConverter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
