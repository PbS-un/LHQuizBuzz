import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readSheet } from 'read-excel-file/node';
import write from 'write-excel-file/node';

const headers = ['題目', '選項 A', '選項 B', '選項 C', '選項 D'];
const rows = [
  headers.map(value => ({ value, fontWeight: 'bold', color: '#FFE600', backgroundColor: '#172942' })),
  ['一星期有多少天？', 5, 6, 7, 8],
  ['以下哪一個是行星？', '太陽', '地球', '月球', '北極星'],
];
const file = fileURLToPath(new URL('../public/LHQuizBuzz-template.xlsx', import.meta.url));
await mkdir(new URL('../public/', import.meta.url), { recursive: true });
await write(rows, { sheet: '題目', stickyRowsCount: 1, columns: headers.map((_, index) => ({ width: index === 0 ? 46 : 20 })) }).toFile(file);

const check = await readSheet(file);
if (check.length !== 3 || check[0].join('|') !== headers.join('|') || check.at(-1)[0] !== rows.at(-1)[0]) {
  throw new Error('Excel 範本驗證失敗');
}
console.log('Excel 範本已寫入 public/LHQuizBuzz-template.xlsx');

