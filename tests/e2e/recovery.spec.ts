import { expect, test, type Page } from '@playwright/test';
import { createGameServer } from '../../packages/server/src/app.js';
import { loadConfig } from '../../packages/server/src/config.js';
import { INVITE_TTL_MS } from '../../packages/server/src/service/room.js';

const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: true });
const cell = (page: Page, n: number) => page.locator(`[data-cell="${n}"]`);
const invite = async (host: Page, seat: string) => {
  const link = host.getByTestId('invite-' + seat);
  await expect(link).toHaveAttribute('href', /#room=/);
  return (await link.getAttribute('href'))!;
};

test('expired and replaced invitations, lost ACKs, offline recovery and tab replacement', async ({
  page: host,
  browser,
}) => {
  // The clock and rate budgets are isolated from the full match on the Playwright web server.
  let now = Date.now();
  const server = createGameServer({
    config: loadConfig({
      NODE_ENV: 'test',
      TEST_MODE: 'true',
      BIND_HOST: '127.0.0.1',
      PORT: '0',
      LOG_LEVEL: 'error',
    }),
    clock: () => now,
    rng: { int: () => 0, id: () => crypto.randomUUID().replaceAll('-', '') },
  });
  const origin = 'http://127.0.0.1:' + (await server.listen());
  const contexts = await Promise.all(
    [320, 430].map((width) =>
      browser.newContext({
        viewport: { width, height: 844 },
        isMobile: true,
        hasTouch: true,
      }),
    ),
  );
  try {
    const [a, b] = await Promise.all([contexts[0]!.newPage(), contexts[1]!.newPage()]);
    for (const page of [host, a, b]) page.on('dialog', (d) => void d.accept());
    await host.setViewportSize({ width: 1280, height: 720 });
    await host.goto(origin + '/host');
    await button(host, 'ルームを作成').click();
    const expired = await invite(host, 'A');
    await host.reload();
    await expect(host.getByTestId('invite-A')).toHaveAttribute('href', expired);
    now += INVITE_TTL_MS;
    await a.goto(expired);
    await button(a, '参加する').tap();
    await expect(a.getByRole('alert')).toContainText('期限が切れました');
    for (const seat of ['A', 'B'])
      await host
        .getByTestId('join-' + seat)
        .getByRole('button', { name: '招待を再発行' })
        .click();
    const link = await invite(host, 'A');
    expect(link).not.toBe(expired);
    await a.goto(expired);
    await button(a, '参加する').tap();
    await expect(a.getByRole('alert')).toContainText('招待が無効');
    const blocked = await contexts[1]!.newPage();
    await blocked.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new Error('unavailable');
      };
    });
    await blocked.goto(link);
    await expect(button(blocked, '参加する')).toBeDisabled();
    await expect(blocked.getByRole('alert')).toContainText('保存できません');
    await blocked.close();
    // Drop both hint ACKs and the first reveal ACK before the app observes them.
    for (const page of [a, b]) {
      await page.addInitScript(() => {
        const NativeSocket = window.WebSocket;
        window.WebSocket = class extends NativeSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            this.addEventListener('message', (event) => {
              const remaining = Number(sessionStorage.getItem('dropAck') ?? 0);
              if (remaining > 0 && typeof event.data === 'string' && event.data.startsWith('43')) {
                event.stopImmediatePropagation();
                sessionStorage.setItem('dropAck', String(remaining - 1));
                if (sessionStorage.getItem('cut') === 'yes') this.close();
              }
            });
          }
        };
      });
    }
    const name = '同じ名前のプレイヤーです１２３４';
    for (const [page, url] of [
      [a, link],
      [b, await invite(host, 'B')],
    ] as const) {
      await page.goto(url);
      await button(page, '参加する').tap();
      await page.getByLabel('表示名').fill(name);
      await button(page, '名前を保存').tap();
      await button(page, '準備完了').tap();
      await expect(page.getByText('PCでの開始を待っています。')).toBeVisible();
    }
    const duplicate = await contexts[1]!.newPage();
    await duplicate.goto(link);
    await button(duplicate, '参加する').tap();
    await expect(duplicate.getByRole('alert')).toContainText('使用済み');
    await duplicate.close();
    await button(host, '対戦開始').click();
    await cell(b, 9).tap();
    await b.reload();
    await expect(button(b, /罠を確定/)).toBeDisabled();
    await cell(b, 9).tap();
    await button(b, /罠を確定/).tap();
    await a.evaluate(() => sessionStorage.setItem('dropAck', '2'));
    const hint = button(a, 'ヒントを使う');
    await hint.evaluate(doubleClick);
    await expect(a.getByText(/安全な番号は 1 です/)).toBeVisible();
    await expect(cell(a, 1)).toBeEnabled();
    expect(await a.evaluate(() => sessionStorage.getItem('dropAck'))).toBe('0');
    await expect(host.getByTestId('hint-A')).toHaveText('0');
    await cell(a, 12).tap();
    await button(a, /選択を確定/).tap();
    await expect(button(b, '判定する')).toBeEnabled();
    await b.reload();
    await expect(cell(b, 9)).toHaveClass(/trap/);
    await expect(cell(b, 12)).toHaveClass(/selected/);
    await expect(a.locator('.cell.trap')).toHaveCount(0);
    await expect(host.locator('.cell.trap,.cell.hint')).toHaveCount(0);
    await contexts[0]!.setOffline(true);
    await a.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(button(b, '判定する')).toBeDisabled({ timeout: 20000 });
    await contexts[0]!.setOffline(false);
    await expect(button(b, '判定する')).toBeEnabled({ timeout: 20000 });
    await expect(cell(a, 12)).toHaveClass(/selected/);
    await expect(cell(a, 1)).toHaveClass(/hint/);
    await b.evaluate(() => {
      sessionStorage.setItem('dropAck', '1');
      sessionStorage.setItem('cut', 'yes');
    });
    await button(b, '判定する').evaluate(doubleClick);
    await expect(b.getByTestId('turn-result')).toBeVisible();
    expect(await b.evaluate(() => sessionStorage.getItem('dropAck'))).toBe('0');
    await expect(host.getByTestId('score-A')).toHaveText('12');
    await expect(host.getByTestId('turn-result')).toContainText(`A（${name}）`);
    await expect(host.locator('.history-panel summary')).toContainText('(1)');
    await button(host, '次のターン').click();
    await cell(a, 9).tap();
    await button(a, /罠を確定/).tap();
    await expect(cell(a, 9)).toHaveClass(/trap/);
    const replacement = await contexts[0]!.newPage();
    const session = await a.evaluate(() => sessionStorage.getItem('pg:player:v1'));
    await replacement.addInitScript(
      (value) => sessionStorage.setItem('pg:player:v1', value!),
      session,
    );
    await replacement.goto(origin + '/play');
    await expect(replacement.locator('.cell.trap')).toHaveCount(1);
    await expect(a.getByRole('alert')).toContainText('別のタブ');
    await expect(a.locator('.cell.trap')).toHaveCount(0);
    await expect(button(a, '再接続')).toBeVisible();
    await expect(cell(b, 1)).toBeEnabled();
    await host.setViewportSize({ width: 1920, height: 1080 });
    await expect(host.locator('.cell')).toHaveCount(12);
    await b.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    expect(await b.evaluate(() => document.documentElement.scrollWidth)).toBe(430);
    await button(host, '部屋を終了').click();
    await expect(replacement.getByText('部屋が終了しました')).toBeVisible();
    await expect(b.getByText('部屋が終了しました')).toBeVisible();
    await button(a, '再接続').click();
    await expect(a.getByText('部屋が終了しました')).toBeVisible();
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()));
    await server.close();
  }
});

function doubleClick(el: HTMLElement | SVGElement) {
  if (!(el instanceof HTMLButtonElement)) throw new Error('Expected a button');
  el.click();
  el.click();
}
