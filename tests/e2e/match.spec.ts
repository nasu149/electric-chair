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
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  contexts.push(ctx);
  const p = await ctx.newPage();
  p.on('dialog', (d) => void d.accept());
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(href!);
  await p.getByRole('button', { name: '参加する', exact: true }).click();
  await expect(p.getByRole('heading', { name: '準備する' })).toBeVisible();
  await p.getByLabel('表示名').fill(seat === 'A' ? 'Player A' : 'Player B');
  await p.getByRole('button', { name: '名前を保存' }).click();
  await p.getByRole('button', { name: '準備完了', exact: true }).click();
  await expect(p.getByText('PCでの開始を待っています。')).toBeVisible();
  return { p, ctx };
}
test('3 independent browser sessions play a full match, reconnect, rematch and close', async ({
  page: host,
  browser,
}, testInfo) => {
  const contexts: BrowserContext[] = [],
    errors: string[] = [];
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
    ];
    for (let i = 0; i < turns.length; i++) {
      const c = i % 2 === 0 ? first : second,
        s = c === first ? second : first,
        [trap, pick] = turns[i]!;
      await expect(players[s].getByText('あなたは罠役')).toBeVisible();
      await players[s].locator('button[data-cell="' + trap + '"]').click();
      await players[s].getByRole('button', { name: /罠を確定/ }).click();
      await expect(players[c].getByText('あなたは回収役')).toBeVisible();
      if (i === 0) {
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
        if (testInfo.project.name === 'chromium') {
          await host.screenshot({ path: testInfo.outputPath('host-playing.png') });
          await players[c].screenshot({ path: testInfo.outputPath('mobile-playing.png') });
        }
      }
      await players[c].locator('button[data-cell="' + pick + '"]').click();
      await expect(host.locator('[data-cell="' + pick + '"]')).toHaveClass(/selected/);
      await players[c].getByRole('button', { name: /選択を確定/ }).click();
      await players[s].getByRole('button', { name: '判定する' }).click();
      await expect(host.getByTestId('turn-result')).toBeVisible();
      await expect(host.locator('[data-cell="' + pick + '"]')).toHaveClass(/removed/);
      if (i < turns.length - 1) {
        await host.getByRole('button', { name: '次のターン' }).click();
        await expect(host.getByTestId('turn-result')).toHaveCount(0);
      }
    }
    await expect(host.getByTestId('winner')).toContainText('40点到達');
    await expect(host.getByTestId('score-' + first)).toHaveText('40');
    await expect(host.getByTestId('score-' + second)).toHaveText('6');
    await host.getByRole('button', { name: '再戦', exact: true }).click();
    for (const p of [a.p, b.p]) {
      await p.getByRole('button', { name: '準備完了', exact: true }).click();
    }
    await host.getByRole('button', { name: '対戦開始' }).click();
    await expect(host.locator('[data-player="' + second + '"]')).toHaveClass(/active-player/);
    await expect(host.getByTestId('hint-' + first)).toHaveText('1');
    await expect(host.getByTestId('score-' + first)).toHaveText('0');
    // G02: collect 12, then lose all accumulated points and finish on the third hit.
    const hitTurns = [
      [9, 12],
      [11, 1],
      [11, 11],
      [11, 2],
      [11, 11],
      [11, 3],
      [11, 11],
    ];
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
    await host.getByRole('button', { name: '部屋を終了' }).click();
    await expect(host.getByRole('heading', { name: '部屋を終了しました' })).toBeVisible();
    await expect(a.p.getByRole('heading', { name: '部屋が終了しました' })).toBeVisible();
    await expect(b.p.getByRole('heading', { name: '部屋が終了しました' })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    for (const ctx of contexts) await ctx.close();
  }
});
