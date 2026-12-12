import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const base = process.env.TEST_PAGE_URL || 'http://localhost:5173/LHQuizBuzz/';
const browser = await chromium.launch({
  executablePath: process.env.TEST_BROWSER_PATH || undefined,
  headless: true,
});
const output = new URL('../.artifacts/', import.meta.url);

async function expectText(locator, text) {
  await locator.getByText(text, { exact: true }).waitFor();
}
async function enabled(locator) {
  for (let attempts = 0; attempts < 50; attempts++) {
    if (await locator.isEnabled()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('Expected control to become enabled');
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const aDevice = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const bDevice = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  const host = await desktop.newPage();
  const problems = [];
  host.on('pageerror', error => problems.push(error.message));
  if (process.env.TEST_DEBUG) host.on('websocket', socket => {
    socket.on('framereceived', ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame[3] === 'postgres_changes') console.log('Host Realtime version:', frame[4].data.record.version);
      if (frame[3] === 'system') console.log('Host Realtime:', frame[4].status, frame[4].message);
    });
  });
  host.on('dialog', dialog => dialog.accept());
  await mkdir(output, { recursive: true });

  await host.goto(base);
  await expectText(host, '搶答比賽');
  await host.screenshot({ path: fileURLToPath(new URL('landing.png', output)) });
  await host.getByRole('link', { name: '主持登入' }).click();
  await host.getByLabel('帳號', { exact: true }).fill(process.env.TEST_HOST_LOGIN || 'admin');
  await host.getByLabel('密碼').fill('incorrect-' + crypto.randomUUID());
  await host.getByRole('button', { name: '登入', exact: true }).click();
  await expectText(host, '主持帳號或密碼不正確。');
  await host.getByLabel('密碼').fill(process.env.TEST_HOST_PASSWORD);
  await host.getByRole('button', { name: '登入', exact: true }).click();
  const newGame = host.getByRole('button', { name: '建立新比賽' });
  const title = host.getByLabel('比賽名稱');
  await title.or(newGame).waitFor();
  if (await newGame.isVisible()) await newGame.click();
  assert.equal(await title.inputValue(), '搶答比賽');
  await title.fill('LHQuizBuzz 驗收賽');
  await host.getByRole('button', { name: '建立房間' }).click();
  await host.getByRole('heading', { name: '隊伍入場' }).waitFor();

  const [download] = await Promise.all([
    host.waitForEvent('download'), host.getByRole('link', { name: '下載 Excel 範本' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), 'LHQuizBuzz-template.xlsx');
  const template = await download.path();
  await host.locator('input[type=file]').setInputFiles({
    name: '錯誤題單.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('invalid'),
  });
  await expectText(host, '無法讀取此 Excel 檔案。');
  const { readFile } = await import('node:fs/promises');
  await host.locator('input[type=file]').setInputFiles({
    name: 'LHQuizBuzz-template.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: await readFile(template),
  });
  await host.getByRole('button', { name: '載入 2 題' }).click();
  await expectText(host, '已載入 2 題。');

  const playUrl = await host.getByRole('link', { name: '開啟入場頁' }).getAttribute('href');
  const displayUrl = await host.getByRole('link', { name: '開啟投影' }).getAttribute('href');
  const display = await desktop.newPage();
  await display.setViewportSize({ width: 1600, height: 900 });
  await display.goto(displayUrl);
  const a = await aDevice.newPage();
  const b = await bDevice.newPage();
  for (const [page, name] of [[a, '甲隊'], [b, '乙隊']]) {
    page.on('pageerror', error => problems.push(error.message));
    await page.goto(playUrl);
    await page.getByLabel('隊名').fill(name);
    await page.getByRole('button', { name: '加入房間' }).click();
    await expectText(page, '等待主持出題');
  }

  await expectText(display, '甲隊');
  await expectText(display, '乙隊');
  await display.getByRole('img', { name: '掃碼加入比賽' }).waitFor();
  await display.screenshot({ path: fileURLToPath(new URL('projection-lobby.png', output)) });
  const firstTeam = display.locator('.scores li').filter({ hasText: '甲隊' });
  const firstTeamShade = await firstTeam.evaluate(row => getComputedStyle(row).borderLeftColor);
  await host.getByRole('button', { name: '顯示第一題' }).click();
  await expectText(a, '一星期有多少天？');
  const studentQuestion = a.getByRole('region', { name: '題目', exact: true });
  await expectText(studentQuestion, '第 1 題');
  await expectText(studentQuestion, '讀題中');
  const displayQuestion = display.getByRole('region', { name: '題目', exact: true });
  await expectText(displayQuestion, '讀題中');
  const optionColors = await displayQuestion.locator('li').evaluateAll(
    options => options.map(option => getComputedStyle(option).borderLeftColor),
  );
  assert.equal(new Set(optionColors).size, 4);
  assert.equal(await studentQuestion.locator('li').count(), 4);
  const [optionA, optionB, optionC] = await studentQuestion.locator('li').evaluateAll(
    options => options.map(option => ({ left: option.offsetLeft, top: option.offsetTop })),
  );
  assert.ok(optionB.left > optionA.left && optionB.top === optionA.top);
  assert.ok(optionC.left === optionA.left && optionC.top > optionA.top);
  assert.equal(await a.locator('.topbar .player-score strong').textContent(), '0');
  const aBuzz = a.getByRole('button', { name: '搶答', exact: true });
  const bBuzz = b.getByRole('button', { name: '搶答', exact: true });
  assert.equal(await aBuzz.isDisabled(), true);
  await host.getByRole('button', { name: '開放搶答' }).click();
  await enabled(aBuzz);
  await expectText(studentQuestion, '搶答開放');
  await a.screenshot({ path: fileURLToPath(new URL('student-mobile.png', output)) });
  await aBuzz.click();
  await expectText(display.locator('.winner'), '甲隊');
  await display.screenshot({ path: fileURLToPath(new URL('projection-result.png', output)), animations: 'disabled' });
  await host.getByRole('button', { name: '答錯', exact: true }).click();
  await host.getByRole('button', { name: '甲隊 扣 10 分' }).click();
  await host.getByRole('button', { name: '重新開放' }).click();
  await enabled(bBuzz);
  await expectText(a, '你隊本題已答錯，下一題可再搶。');
  assert.equal(await aBuzz.isDisabled(), true);
  assert.equal(await bBuzz.locator('img').count(), 0);
  const portraitBuzzer = await bBuzz.boundingBox();
  assert.ok(portraitBuzzer.width >= 220 && portraitBuzzer.y + portraitBuzzer.height <= 1180);
  await b.screenshot({ path: fileURLToPath(new URL('student-ipad-portrait.png', output)) });
  await b.setViewportSize({ width: 1180, height: 820 });
  const landscapeBuzzer = await bBuzz.boundingBox();
  const landscapeQuestion = await b.getByRole('region', { name: '題目', exact: true }).boundingBox();
  assert.ok(landscapeBuzzer.x > landscapeQuestion.x + landscapeQuestion.width);
  assert.ok(landscapeBuzzer.width >= 220 && landscapeBuzzer.y + landscapeBuzzer.height <= 820);
  await b.screenshot({ path: fileURLToPath(new URL('student-ipad-landscape.png', output)) });
  await bBuzz.tap();
  await expectText(display.locator('.winner'), '乙隊');
  await host.getByRole('button', { name: '答對', exact: true }).click();
  const plus = host.getByRole('button', { name: '乙隊 加 10 分' });
  await plus.click();
  await plus.click();
  await expectText(display.locator('.scores'), '20');
  await expectText(b.locator('.topbar .player-score'), '20');
  await host.getByRole('button', { name: '撤銷最近一次調分' }).click();
  await expectText(display.locator('.scores'), '10');

  await host.reload();
  await host.getByRole('button', { name: '下一題', exact: true }).click();
  await expectText(display, '以下哪一個是行星？');
  await host.getByRole('button', { name: '開放搶答' }).click();
  await enabled(aBuzz);
  await expectText(studentQuestion, '搶答開放');

  await aDevice.setOffline(true);
  await expectText(a, '同步中');
  assert.equal(await aBuzz.isDisabled(), true);
  await aDevice.setOffline(false);
  await a.reload();
  await enabled(aBuzz);
  await expectText(studentQuestion, '搶答開放');

  await host.screenshot({ path: fileURLToPath(new URL('host.png', output)) });
  await display.setViewportSize({ width: 1600, height: 900 });
  await display.screenshot({ path: fileURLToPath(new URL('projection.png', output)) });
  await host.getByRole('button', { name: '結束比賽' }).click();
  await display.getByRole('heading', { name: '最終排名' }).waitFor();
  await expectText(display.locator('.scores'), '-10');
  assert.equal(await firstTeam.evaluate(row => getComputedStyle(row).borderLeftColor), firstTeamShade);
  await display.screenshot({ path: fileURLToPath(new URL('projection-final.png', output)) });
  assert.deepEqual(problems, []);
  console.log('Browser flow passed for host, 2 teams, and projector.');
} finally {
  await browser.close();
}

