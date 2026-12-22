import type { CellValue, SheetData } from 'read-excel-file/browser';
import type { Question } from './api';

const headers = ['題目', '選項 A', '選項 B', '選項 C', '選項 D'];
const maxSize = 1024 * 1024;

function cellText(cell: CellValue | null | undefined) {
  return cell === null || cell === undefined ? '' : String(cell).trim();
}

export function parseQuestionRows(rows: SheetData): Question[] {
  const [header, ...data] = rows;
  if (!header || headers.some((value, index) => cellText(header[index]) !== value)) {
    throw new Error('第 1 列欄位應為「題目、選項 A、選項 B、選項 C、選項 D」。');
  }
  const questions: Question[] = [];
  for (const [index, row] of data.entries()) {
    const number = index + 2;
    const values = headers.map((_, column) => row[column]);
    if (values.every(value => !cellText(value))) continue;
    if (questions.length === 250) throw new Error('第 ' + number + ' 列超出 250 題上限。');
    if (values.some(value => value != null && typeof value !== 'string' && typeof value !== 'number')) {
      throw new Error('第 ' + number + ' 列請使用文字或數值。');
    }
    const [prompt, ...options] = values.map(cellText);
    if (!prompt || Array.from(prompt).length > 350) {
      throw new Error('第 ' + number + ' 列的題目須為 1 至 350 字。');
    }
    while (options.length && !options[options.length - 1]) options.pop();
    if (options.length < 2 || options.some(option => !option || Array.from(option).length > 100)) {
      throw new Error('第 ' + number + ' 列須填寫 2 至 4 個連續選項，每項最多 100 字。');
    }
    questions.push({ prompt, options });
  }
  if (!questions.length) throw new Error('題單內沒有題目。');
  return questions;
}

export async function readWorkbook(file: File): Promise<Question[]> {
  if (!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('請選擇 .xlsx 題單。');
  if (file.size > maxSize) throw new Error('題單檔案上限為 1 MB。');
  const { readSheet } = await import('read-excel-file/browser');
  let rows: SheetData;
  try {
    rows = await readSheet(file, 1);
  } catch {
    throw new Error('無法讀取此 Excel 檔案。');
  }
  return parseQuestionRows(rows);
}

