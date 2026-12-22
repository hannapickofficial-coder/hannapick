// 업체 양식 엑셀: '구매목록'(라릴라). 업체 주소·계좌 같은 정보는 코드에 넣지 않고 DB 설정에서 읽음
window.HPSheets = (function () {
  const LIB = 'vendor/exceljs.js'; let loading = null;
  const load = () => window.ExcelJS ? Promise.resolve() : loading ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = () => { loading = null; no(new Error('엑셀 기능을 불러오지 못했어요. 다시 눌러주세요.')); }; document.head.append(s); });
  const W = '#,###,### "원"', F = (size, bold, color) => ({ name: '맑은 고딕', size, bold: !!bold, ...(color ? { color: { argb: color } } : {}) }), fill = c => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: c } });
  const box = s => ({ top: { style: s }, bottom: { style: s }, left: { style: s }, right: { style: s } }), YEL = 'FFFFFF00', mid = h => ({ horizontal: h, vertical: 'middle', wrapText: true });

  async function build(ExcelJS, { lines, date, info, seller }) {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('발주서', { views: [{ state: 'frozen', ySplit: 9 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '9:9' } });
    [3.6, 31.9, 1.9, 6, 15, 10, 44.6, 13.4, 10.8, 7, 14.9, 17.4, 17, 15].forEach((w, i) => ws.getColumn(i + 1).width = w);
    const put = (a, v, font, al, fmt) => { const c = ws.getCell(a); c.value = v; c.font = font; if (al) c.alignment = al; if (fmt) c.numFmt = fmt; return c; }, L = info.lines || [];
    ws.getRow(1).height = 60; put('B1', info.vendor, F(28, true), { vertical: 'middle' });
    [2, 3, 4, 6, 7].forEach((r, i) => { put('B' + r, L[i] || '', F(11), { vertical: 'middle' }); ws.getRow(r).height = 22; });
    put('D3', '구매목록', F(10, true)); for (const c of 'DEFGHIJ') ws.getCell(c + 3).border = { bottom: { style: 'thin' } };
    put('M2', 'DATE', F(9), mid('center')); put('M3', new Date(date + 'T00:00:00Z'), F(10), mid('center'), 'yyyy-mm-dd');
    ws.getRow(5).height = 6; ws.getRow(8).height = 6; ws.mergeCells('D5:J8'); put('D5', seller, F(20, true), mid('center'));
    ws.getRow(9).height = 36; put('B9', '고객정보', F(9, true)).border = { bottom: { style: 'thin' } };
    ['No.', '고객ID', 'CODE', '제품명', '컬러', '사이즈', '수량', '라이브단가', '셀러단가\n(vat포함)', '셀러 입금가'].forEach((h, i) => { const c = ws.getCell(9, 4 + i); c.value = h; c.font = F(10, true); c.alignment = mid('center'); c.border = box('thin'); });
    put('B11', `업체명 : ${seller}`, F(10)); ws.mergeCells('B16:B19'); put('B16', info.account || '', F(14, true), { vertical: 'middle', wrapText: true });

    const norm = lines.filter(l => !l.back), back = lines.filter(l => l.back), rows = [...norm, ...(back.length ? [null, ...back] : [])]; while (rows.length < 10) rows.push(null);
    const first = 10, last = first + rows.length - 1;
    rows.forEach((l, i) => {
      const r = first + i, row = ws.getRow(r); row.height = 25; const v = [i + 1, '', l?.code || '', l ? (l.back ? '미송' : l.name) : '', l?.color || '', l?.size || '', l?.qty ?? null, l?.price ?? null];
      v.forEach((x, k) => { row.getCell(4 + k).value = x; });
      if (l) {
        const ratio = l.price ? Math.round(l.cost / l.price * 1e4) / 1e4 : 0, exact = l.price && Math.round(l.price * ratio) === l.cost;
        row.getCell(12).value = exact ? { formula: `ROUND(K${r}*${ratio},0)`, result: l.cost } : l.cost;
        row.getCell(13).value = { formula: `J${r}*L${r}`, result: l.qty * l.cost }; row.getCell(14).value = { formula: `K${r}*J${r}`, result: l.qty * l.price };
      }
      for (let c = 4; c <= 13; c++) { const x = row.getCell(c); x.font = F(12, c === 13); x.alignment = mid(c >= 11 ? 'right' : 'center'); x.border = box('thin'); if (c >= 11) x.numFmt = W; if (c === 10) x.numFmt = '#,##0'; if (c === 13) x.fill = fill('FFF9E7F7'); if (l?.back && c <= 12) x.fill = fill(YEL); }
      const n = row.getCell(14); n.font = F(9, false, 'FF999999'); n.numFmt = W; n.alignment = mid('right');
    });
    ws.autoFilter = `D9:M${last}`;
    const sum = (a, k) => a.reduce((s, l) => s + k(l), 0), qty = sum(lines, l => l.qty), money = sum(lines, l => l.qty * l.cost), bq = sum(back, l => l.qty), t = last + 2, S = `J${first}:J${last}`;
    put('J' + (last + 1), { formula: `SUM(${S})`, result: qty }, F(12, true), mid('center'));
    [['총수량', { formula: `SUM(${S})`, result: qty }], ['환불', 0, 'FFCCECFF'], ['미송', bq ? { formula: `SUM(J${last - back.length + 1}:J${last})`, result: bq } : 0, YEL], ['발송', { formula: `D${t}-D${t + 1}-D${t + 2}`, result: qty - bq }]].forEach(([n, v, c], i) => { for (const [a, x] of [['D', v], ['E', n]]) { const k = put(a + (t + i), x, F(11, true), mid('center')); k.border = box('medium'); if (c) k.fill = fill(c); } ws.getRow(t + i).height = 25; });
    const M = `SUM(M${first}:M${last})`; [[t, '합계', { formula: M, result: money }], [t + 2, '총 합계', { formula: `L${t}`, result: money }, 'FFFF0000']].forEach(([r, n, v, col]) => { put('K' + r, n, F(12, true)); ws.mergeCells(`L${r}:M${r}`); put('L' + r, v, F(12, true, col), mid('center'), W); for (const c of 'KLM') ws.getCell(c + r).border = { top: { style: 'thin' }, bottom: { style: 'thin' } }; });
    ws.pageSetup.printArea = `A1:M${t + 4}`;
    return wb;
  }
  async function download(opt, name) {
    await load(); const wb = await build(window.ExcelJS, opt), buf = await wb.xlsx.writeBuffer(), a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = name + '.xlsx'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return { build, download };
})();
