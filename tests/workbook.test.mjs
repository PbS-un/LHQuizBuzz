import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { readSheet } from 'read-excel-file/node';
import { parseQuestionRows } from '../src/workbook.ts';

const header = ['題目', '選項 A', '選項 B', '選項 C', '選項 D'];

test('the downloadable template imports in order with numeric options as text', async () => {
  const path = fileURLToPath(new URL('../public/LHQuizBuzz-template.xlsx', import.meta.url));
  const result = parseQuestionRows(await readSheet(path));
  assert.deepEqual(result, [
    { prompt: '一星期有多少天？', options: ['5', '6', '7', '8'] },
    { prompt: '以下哪一個是行星？', options: ['太陽', '地球', '月球', '北極星'] },
  ]);
});

test('invalid headers and choice gaps include their row numbers', () => {
  assert.throws(() => parseQuestionRows([['Question'], ['x', 'a', 'b']]), /第 1 列/);
  assert.throws(() => parseQuestionRows([header, ['正常題', 'a', 'b'], [], ['壞題', 'a', null, 'c']]), /第 4 列/);
  assert.throws(() => parseQuestionRows([header, [null, 'a', 'b']]), /第 2 列/);
  assert.throws(() => parseQuestionRows([header, ['一題', '選項一']]), /第 2 列/);
});

