import { test, expect, type Browser, type Page, type BrowserContext } from '@playwright/test';
type Seat = 'A' | 'B';
async function phone(
  browser: Browser,
  host: Page,
  seat: Seat,
  contexts: BrowserContext[],
  errors: string[],
) {
  const href = await host.getByTestId('invite-' + seat).getAttribute('href');
  expect(href).toBeTruthy();
  const ctx = await browser.newContext({
    viewport: seat === 'A' ? { width: 390, height: 844 } : { width: 320, height: 640 },
    isMobile: true,
    hasTouch: true,
  });
  contexts.push(ctx);
  const p = await ctx.newPage();
  p.on('dialog', (d) => void d.accept());
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(href!);
  await p.getByRole('button', { name: '参加する', exact: true }).tap();
  await expect(p.getByRole('heading', { name: '準備する' })).toBeVisible();
  await p.getByLabel('表示名').fill(seat === 'A' ? 'さくら' : 'あおい');
  await p.getByRole('button', { name: '名前を保存' }).click();
  await p.getByRole('button', { name: '準備完了', exact: true }).click();
  await expect(p.getByText('PCでの開始を待っています。')).toBeVisible();
  return { p, ctx };
}
const cell = (page: Page, n: number) => page.locator(`[data-cell="${n}"]`);
async function capture(page: Page, path: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    overlapping: [...document.querySelectorAll('.cell')]
      .filter((el) => {
        const note = el.querySelector('.cell-note')!;
        return note.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom;
      })
      .map((el) => el.textContent),
    undersized: [...document.querySelectorAll('button')]
      .filter((button) => {
        const r = button.getBoundingClientRect();
        return r.height > 0 && (r.height < 44 || r.width < 44);
      })
      .map((button) => button.textContent),
  }));
  expect(dimensions.width).toBe(dimensions.viewport);
  expect(dimensions.overlapping).toEqual([]);
  expect(dimensions.undersized).toEqual([]);
  await page.screenshot({ path, fullPage: true, animations: 'disabled', scale: 'css' });
}
test('3 independent browser sessions play a full match, reconnect, rematch and close', async ({
  page: host,
  browser,
}, testInfo) => {
  test.setTimeout(150000);
  const contexts: BrowserContext[] = [],
    errors: string[] = [];
  const shot = (page: Page, name: string) => capture(page, testInfo.outputPath(name + '.png'));
  host.on('dialog', (d) => void d.accept());
  host.on('pageerror', (e) => errors.push(e.message));
  try {
    await host.setViewportSize({ width: 1366, height: 900 });
    await host.goto('/host');
    await host.getByRole('button', { name: 'ルームを作成' }).click();
    await expect(host.getByRole('heading', { name: 'スマホでQRを読み取る' })).toBeVisible();
    const a = await phone(browser, host, 'A', contexts, errors),
      b = await phone(browser, host, 'B', contexts, errors);
    await expect(host.getByRole('button', { name: '対戦開始' })).toBeEnabled();
    await expect(host.getByText('PCでの開始を待っています。')).toHaveCount(2);
    await expect(host.getByTestId('invite-A')).toHaveCount(0);
    await expect(host.getByTestId('invite-B')).toHaveCount(0);
    await shot(host, 'host-ready');
    await host.getByRole('button', { name: '対戦開始' }).click();
    const first: Seat =
      (await host.locator('[data-player="A"] .player-meta span').textContent()) === '回収役'
        ? 'A'
        : 'B';
    const second: Seat = first === 'A' ? 'B' : 'A';
    const players = { A: a.p, B: b.p };
    await expect(host.locator('[data-player="' + first + '"]')).toHaveClass(/active-player/);
    const turns = [
      [9, 12],
      [11, 1],
      [10, 11],
      [3, 2],
      [7, 10],
      [8, 3],
      [4, 7],
    ] as const;
    for (let i = 0; i < turns.length; i++) {
      const c = i % 2 === 0 ? first : second,
        s = c === first ? second : first,
        [trap, pick] = turns[i]!;
      await expect(players[s].getByText('あなたは罠役')).toBeVisible();
      await cell(players[s], trap).tap();
      await players[s].getByRole('button', { name: /罠を確定/ }).click();
      await expect(players[c].getByText('あなたは回収役')).toBeVisible();
      if (i === 0) {
        await expect(cell(players[s], trap)).toHaveClass(/trap/);
        await expect(host.locator('.cell.trap,.cell.hint')).toHaveCount(0);
        await expect(players[c].locator('.cell.trap')).toHaveCount(0);
        for (const [index, choice] of [1, 2, 1, 1].entries()) {
          await cell(players[c], choice).tap();
          if (index === 3) {
            await expect(cell(host, 1)).not.toHaveClass(/selected/);
          } else await expect(cell(host, choice)).toHaveClass(/selected/);
        }
        await expect(players[c].getByRole('button', { name: /選択を確定/ })).toBeDisabled();
        await players[c].getByRole('button', { name: 'ヒントを使う' }).click();
        await expect(players[c].getByText(/安全な番号は \d+ です/)).toBeVisible();
        await expect(players[s].getByText(/安全な番号は \d+ です/)).toHaveCount(0);
        await expect(host.getByText(/安全な番号は \d+ です/)).toHaveCount(0);
        await expect(host.getByTestId('hint-' + c)).toHaveText('0');
        // Reload keeps the hint and token without replaying effects.
        await players[c].reload();
        await expect(players[c].getByText(/安全な番号は \d+ です/)).toBeVisible();
        // Navigate away to close the actual socket; return in the same tab, retaining sessionStorage.
        const playUrl = players[c].url();
        await players[c].goto('about:blank');
        await expect(host.getByText('接続していないプレイヤーがいます。')).toBeVisible({
          timeout: 20000,
        });
        await players[c].goto(playUrl);
        await expect(players[c].getByRole('button', { name: 'ヒントを使う' })).toBeDisabled();
        await expect(players[c].locator('button[data-cell="' + pick + '"]')).toBeEnabled({
          timeout: 20000,
        });
        await expect(players[s].locator('.cell.hint')).toHaveCount(0);
        await expect(host.locator('.cell.trap,.cell.hint')).toHaveCount(0);
        await shot(host, 'host-playing');
        await shot(a.p, 'phone-a');
        await shot(b.p, 'phone-b');
      } else if (i === 2) {
        await expect(players[c].getByRole('button', { name: 'ヒントを使う' })).toBeDisabled();
        await expect(players[c].getByText('この試合ではヒント使用済み。')).toBeVisible();
      }
      await cell(players[c], pick).tap();
      await expect(host.locator('[data-cell="' + pick + '"]')).toHaveClass(/selected/);
      await players[c].getByRole('button', { name: /選択を確定/ }).click();
      await players[s].getByRole('button', { name: '判定する' }).click();
      await expect(host.getByTestId('turn-result')).toBeVisible();
      await expect(host.locator('[data-cell="' + pick + '"]')).toHaveClass(/removed/);
      if (i === 0) {
        await players[c].reload();
        await expect(players[c].getByTestId('turn-result')).toBeVisible();
        await expect(players[c].getByTestId('score-' + first)).toHaveText('12');
      }
      if (i < turns.length - 1) {
        await host.getByRole('button', { name: '次のターン' }).click();
        await expect(host.getByTestId('turn-result')).toHaveCount(0);
      }
    }
    await expect(host.getByTestId('winner')).toContainText('40点到達');
    await expect(host.getByTestId('score-' + first)).toHaveText('40');
    await expect(host.getByTestId('score-' + second)).toHaveText('6');
    await expect(host.getByRole('button', { name: '次のターン' })).toHaveCount(0);
    await shot(host, 'host-40');
    await host.reload();
    await host.getByRole('button', { name: '再戦', exact: true }).click();
    for (const p of [a.p, b.p]) {
      await p.getByRole('button', { name: '準備完了', exact: true }).click();
    }
    await host.getByRole('button', { name: '対戦開始' }).click();
    await expect(host.locator('[data-player="' + second + '"]')).toHaveClass(/active-player/);
    for (const p of [first, second]) {
      await expect(host.getByTestId('hint-' + p)).toHaveText('1');
      await expect(host.getByTestId('score-' + p)).toHaveText('0');
      await expect(host.getByTestId('miss-' + p)).toHaveText('0');
    }
    await expect(host.locator('.cell.removed')).toHaveCount(0);
    await shot(host, 'host-rematch');
    // G02: collect 12, then lose all accumulated points and finish on the third hit.
    const hitTurns = [
      [9, 12],
      [11, 1],
      [11, 11],
      [11, 2],
      [11, 11],
      [11, 3],
      [11, 11],
    ] as const;
    for (let i = 0; i < hitTurns.length; i++) {
      const c = i % 2 === 0 ? second : first,
        s = c === second ? first : second;
      const [trap, pick] = hitTurns[i]!;
      await players[s].locator('button[data-cell="' + trap + '"]').click();
      await players[s].getByRole('button', { name: /罠を確定/ }).click();
      await players[c].locator('button[data-cell="' + pick + '"]').click();
      await players[c].getByRole('button', { name: /選択を確定/ }).click();
      await players[s].getByRole('button', { name: '判定する' }).click();
      await expect(host.getByTestId('turn-result')).toBeVisible();
      if (i === 0) await expect(host.getByTestId('score-' + second)).toHaveText('12');
      if (i === 2) {
        await expect(host.getByTestId('score-' + second)).toHaveText('0');
        await expect(host.getByTestId('score-' + first)).toHaveText('1');
      }
      if (i < hitTurns.length - 1) {
        await host.getByRole('button', { name: '次のターン' }).click();
        await expect(host.getByTestId('turn-result')).toHaveCount(0);
      }
    }
    await expect(host.getByTestId('winner')).toContainText('3回被弾');
    await expect(host.getByTestId('miss-' + second)).toHaveText('3');
    await expect(host.locator('[data-cell="11"]')).not.toHaveClass(/removed/);
    await shot(host, 'host-third-hit');
    await host.getByRole('button', { name: '再戦', exact: true }).click();
    for (const p of [a.p, b.p])
      await p.getByRole('button', { name: '準備完了', exact: true }).tap();
    await host.getByRole('button', { name: '対戦開始' }).click();
    await expect(host.locator('[data-player="' + first + '"]')).toHaveClass(/active-player/);
    const picks = [12, 12, 12, 12, 1, 5, 3, 6, 4, 7, 8, 9, 10, 11, 12];
    for (const [i, pick] of picks.entries()) {
      const collector = players[i % 2 === 0 ? first : second];
      const setter = players[i % 2 === 0 ? second : first];
      await cell(setter, i < 4 ? 12 : 2).tap();
      await setter.getByRole('button', { name: /罠を確定/ }).tap();
      if (i === 14) {
        await collector.getByRole('button', { name: 'ヒントを使う' }).tap();
        await expect(collector.getByText(/安全な番号は 12 です/)).toBeVisible();
        await expect(collector.getByRole('button', { name: /選択を確定/ })).toBeDisabled();
      }
      await cell(collector, pick).tap();
      await collector.getByRole('button', { name: /選択を確定/ }).tap();
      await setter.getByRole('button', { name: '判定する' }).tap();
      await expect(host.getByTestId('turn-result')).toContainText(`ターン ${i + 1} の結果`);
      if (i < 14) await host.getByRole('button', { name: '次のターン' }).click();
    }
    for (const page of [host, a.p, b.p]) {
      await expect(page.getByTestId('winner')).toContainText('引き分け');
      await expect(page.getByTestId('winner')).toContainText('残り1枚');
      await expect(page.getByTestId('score-A')).toHaveText('38');
      await expect(page.getByTestId('score-B')).toHaveText('38');
      await expect(page.locator('.cell:not(.removed)')).toHaveCount(1);
      await expect(cell(page, 2)).not.toHaveClass(/removed/);
    }
    await shot(host, 'host-draw');
    await shot(a.p, 'phone-a-draw');
    await shot(b.p, 'phone-b-draw');
    await host.getByRole('button', { name: '部屋を終了' }).click();
    await expect(host.getByRole('heading', { name: '部屋を終了しました' })).toBeVisible();
    await expect(a.p.getByRole('heading', { name: '部屋が終了しました' })).toBeVisible();
    await expect(b.p.getByRole('heading', { name: '部屋が終了しました' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    for (const ctx of contexts) await ctx.close();
  }
});
