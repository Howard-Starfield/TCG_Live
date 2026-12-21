// Live preview: the Event view (score tiers and judge band), the Match view (node and edge states), and the ways between them.
// Each block runs a held scenario: the real demo script replayed quickly up to a step, then frozen.
import { expect, test, type Page } from '@playwright/test';
import { canvas, listPreviewToggle, livePreviewToggle, openConsole } from './support/console';
import { startDemo, type DemoProcess } from './support/demo';

test.use({ viewport: { width: 1440, height: 900 } });

const node = (page: Page, id: string) => canvas(page).locator(`[data-node="${id}"]`);
const viewButton = (page: Page, name: 'Event' | 'Match M1' | 'Match M2') =>
  page.getByRole('group', { name: 'Canvas view' }).getByRole('button', { name, exact: true });

async function expectRing(page: Page, id: string, kind: 'live' | 'waiting' | null): Promise<void> {
  const rings = node(page, id).locator('svg.tcg-flow-ring');
  if (kind === null) await expect(rings).toHaveCount(0);
  else await expect(node(page, id).locator(`svg.tcg-flow-ring.is-${kind}`)).toHaveCount(1);
}

test.describe('Top cut, the default view (script step 19)', () => {
  let demo: DemoProcess;
  test.beforeAll(async () => { demo = await startDemo({ scenario: { steps: 19 } }); });
  test.afterAll(async () => { await demo?.kill(); });

  test('opens by default with the judge band above the bracket, ties left open, and opens a match', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token, appDefaultView: true });
    await expect(canvas(page)).toHaveAttribute('data-view', 'cut');
    await expect(page.getByRole('group', { name: 'Canvas view' }).getByRole('button', { name: 'Top cut', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
    const band = canvas(page).getByTestId('judge-band');
    const cut = canvas(page).getByTestId('top-cut');
    await expect(band.getByRole('button')).toHaveCount(1);
    expect((await band.boundingBox())!.y).toBeLessThan((await cut.boundingBox())!.y);
    // Nobody is separated by points yet, so no seed is chosen: every seed is an open, tied slot.
    await expect(cut.locator('[data-seed]')).toHaveCount(4);
    await expect(cut.getByRole('region', { name: /^Tied for seeds 1–4$/ }).getByRole('button')).toHaveCount(4);
    const box = (await cut.boundingBox())!;
    const overflow = await cut.evaluate(root => [...root.querySelectorAll('*')]
      .filter(el => el.getBoundingClientRect().right > root.getBoundingClientRect().right + 1).length);
    expect(overflow, `nothing past the right edge of a ${Math.round(box.width)} px pane`).toBe(0);

    await cut.getByRole('button', { name: /M1 / }).first().click();
    await expect(canvas(page)).toHaveAttribute('data-view', 'match');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
  });
});

test.describe('judge called on M1, M2 running (script step 19)', () => {
  let demo: DemoProcess;
  test.beforeAll(async () => { demo = await startDemo({ scenario: { steps: 19 } }); });
  test.afterAll(async () => { await demo?.kill(); });

  test('Event view: stages, the judge band on top, then matches grouped by points', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token });
    await expect(canvas(page)).toHaveAttribute('data-view', 'event');
    await expect(viewButton(page, 'Event')).toHaveAttribute('aria-pressed', 'true');

    for (const [stage, state] of [['signup', 'done'], ['checkin', 'done'], ['round', 'live'], ['standings', 'pending']] as const) {
      await expect(node(page, stage), stage).toHaveAttribute('data-state', state);
    }
    const band = canvas(page).getByTestId('judge-band');
    await expect(band.getByRole('button')).toHaveCount(1);
    await expect(band.getByRole('button')).toContainText('M1');
    await expect(band.getByRole('button')).toContainText('Judge called');
    const tier = canvas(page).getByRole('region', { name: '0 points' });
    await expect(tier.getByRole('button')).toHaveCount(2);
    expect((await band.boundingBox())!.y).toBeLessThan((await tier.boundingBox())!.y);

    await expect(node(page, 'M1')).toHaveAttribute('data-state', 'waiting');
    await expect(node(page, 'M1')).toContainText('Needs judge');
    await expect(node(page, 'M1')).toHaveAttribute('aria-label', /judge/i);
    await expect(node(page, 'M2')).toHaveAttribute('data-state', 'live');

    // Clocks and counts use tabular numbers.
    expect(await canvas(page).getByTestId('clock-M2').evaluate(element => getComputedStyle(element).fontVariantNumeric)).toContain('tabular-nums');

    // The running clock ticks; the paused one is frozen.
    await expect(canvas(page).getByTestId('clock-M2')).toHaveAttribute('data-clock-state', 'running');
    await expect(canvas(page).getByTestId('clock-M1')).toHaveAttribute('data-clock-state', 'frozen');
    const shown = await canvas(page).getByTestId('clock-M2').textContent();
    await expect(canvas(page).getByTestId('clock-M2')).not.toHaveText(shown ?? '', { timeout: 5_000 });

    await band.getByRole('button').click();
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
    await expect(viewButton(page, 'Match M1')).toBeFocused();
  });

  test('Match view motion: judge ring and edge move slowly, live ones quickly, done edges not at all', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token });
    const animation = (selector: string) => canvas(page).locator(selector).first()
      .evaluate(element => { const style = getComputedStyle(element); return `${style.animationName} ${style.animationDuration}`; });
    await viewButton(page, 'Match M1').click();
    await expectRing(page, 'judge', 'waiting');
    await expect(canvas(page)).not.toHaveAttribute('data-reduced-motion', /.*/);
    expect(await animation('[data-node="judge"] .tcg-flow-ring-head')).toMatch(/ 6s$/);
    expect(await animation('path.tcg-flow-edge.is-waiting')).toMatch(/ 2\.4s$/);
    expect(await animation('path.tcg-flow-edge.is-done')).toMatch(/^none /);
    await viewButton(page, 'Match M2').click();
    await expectRing(page, 'running', 'live');
    expect(await animation('[data-node="running"] .tcg-flow-ring-head')).toMatch(/ 2\.2s$/);
    expect(await animation('path.tcg-flow-edge.is-active')).toMatch(/ 0\.9s$/);
  });

  test('the view switcher shows each match lifecycle and back', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token });
    await viewButton(page, 'Match M1').click();
    await expect(canvas(page)).toHaveAttribute('data-view', 'match');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
    await expect(viewButton(page, 'Match M1')).toHaveAttribute('aria-pressed', 'true');
    await expect(node(page, 'judge')).toHaveAttribute('data-state', 'waiting');
    await expectRing(page, 'judge', 'waiting');
    await expect(node(page, 'paused')).toHaveAttribute('data-state', 'current');
    await expect(node(page, 'final')).toHaveAttribute('data-state', 'pending');
    await expect(canvas(page).locator('.tcg-flow-edge-label.is-waiting')).toContainText(['called']);

    await viewButton(page, 'Match M2').click();
    await expect(canvas(page)).toHaveAttribute('data-match', 'M2');
    await expect(node(page, 'running')).toHaveAttribute('data-state', 'live');
    await expectRing(page, 'running', 'live');
    await expect(canvas(page).locator('g.tcg-flow-traveler')).toHaveCount(1);

    await viewButton(page, 'Event').click();
    await expect(canvas(page)).toHaveAttribute('data-view', 'event');
    // Choosing a match in the Event view opens its lifecycle too, and Enter does from the keyboard.
    await node(page, 'M2').click();
    await expect(canvas(page)).toHaveAttribute('data-match', 'M2');
    await viewButton(page, 'Event').click();
    await node(page, 'M1').focus();
    await page.keyboard.press('Enter');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
    await expect(viewButton(page, 'Match M1')).toBeFocused();
  });

  test('"Open in live preview" on a needs-you card opens the Match view, even with the pane closed', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token, preferences: { panes: { live: false, list: false } } });
    const card = page.locator('li[data-match="M1"]');
    await expect(card).toContainText('M1 needs a judge');
    await expect(card).toContainText('Judge called');
    await expect(card).toContainText(/Ben Ortiz/);
    await expect(page.getByTestId('live-pane')).toHaveCount(0);

    await card.getByRole('button', { name: 'Open M1 in live preview' }).click();
    await expect(livePreviewToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas(page)).toHaveAttribute('data-view', 'match');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
    await expect(node(page, 'judge')).toHaveAttribute('data-state', 'waiting');
  });

  test('a match row in the Matches list opens it in the Match view (click and Enter)', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token,
      preferences: { panes: { live: false, list: true }, listTab: 'matches' } });
    const table = page.getByRole('table', { name: /^Matches/ });
    const row = (id: string) => table.getByRole('row').filter({ hasText: id }).filter({ has: page.getByRole('cell') });
    await expect(row('M1')).toBeVisible();

    await row('M2').click();
    await expect(livePreviewToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(listPreviewToggle(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M2');

    await viewButton(page, 'Event').click();
    await row('M1').focus();
    await page.keyboard.press('Enter');
    await expect(canvas(page)).toHaveAttribute('data-view', 'match');
    await expect(canvas(page)).toHaveAttribute('data-match', 'M1');
  });
});

test.describe('Event view fits its pane (script step 19)', () => {
  let demo: DemoProcess;
  test.beforeAll(async () => { demo = await startDemo({ scenario: { steps: 19 } }); });
  test.afterAll(async () => { await demo?.kill(); });

  const panes = [['live pane alone at 1440x900', 1440, 900, false], ['both panes at 1440x900', 1440, 900, true],
    ['the sheet at 1000x800', 1000, 800, true]] as const;
  for (const [name, width, height, list] of panes) {
    test(`${name}: reads top to bottom, never sideways, with the judge band in sight`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openConsole(page, { origin: demo.origin, token: demo.token, preferences: { panes: { live: true, list } } });
      if (width < 1100) {
        await livePreviewToggle(page).click();
        await expect(page.getByRole('dialog', { name: 'Previews' })).toBeVisible();
      }
      await expect(node(page, 'M2')).toHaveAttribute('data-state', 'live');
      await expect(canvas(page).getByTestId('judge-band').getByRole('button')).toBeInViewport({ ratio: 1 });
      await expect.poll(() => canvas(page).evaluate(root => {
        const box = root.getBoundingClientRect();
        return [...root.querySelectorAll('.tcg-board *')].filter(element => {
          const rect = element.getBoundingClientRect();
          return rect.width > 1 && (rect.left < box.left - 1 || rect.right > box.right + 1);
        }).map(element => element.className);
      })).toEqual([]);
      await node(page, 'M2').scrollIntoViewIfNeeded();
      await expect(node(page, 'M2')).toBeInViewport({ ratio: 1 });
    });
  }
});

test.describe('M2 resolved by the judge after a dispute (script step 25)', () => {
  let demo: DemoProcess;
  test.beforeAll(async () => { demo = await startDemo({ scenario: { steps: 25 } }); });
  test.afterAll(async () => { await demo?.kill(); });

  test('final match: lifted with its winner, winner by judge, done edges and no ring', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token });
    await expect(node(page, 'M2')).toHaveAttribute('data-state', 'done');
    await expect(canvas(page).getByRole('region', { name: '3 points' }).locator('[data-node="M2"]')).toHaveCount(1);
    await expect(node(page, 'M2')).toContainText('Final');
    await expect(node(page, 'M2')).toContainText('winner · judge');
    await expect(page.locator('li[data-match="M2"]')).toHaveCount(0);
    // M1 runs again after the judge resumed it, but keeps judge attention until a result: "play resumed".
    await expect(page.locator('li[data-match="M1"]')).toContainText('M1 · play resumed');
    await expect(node(page, 'M1')).toHaveAttribute('data-state', 'waiting');

    await viewButton(page, 'Match M2').click();
    for (const step of ['ready', 'running', 'proposal', 'dispute', 'judge', 'final']) {
      await expect(node(page, step), step).toHaveAttribute('data-state', 'done');
    }
    await expect(node(page, 'confirm')).toHaveAttribute('data-state', 'muted');
    await expect(node(page, 'final')).toContainText('D won · judge');
    await expect(canvas(page).locator('svg.tcg-flow-ring')).toHaveCount(0);
    await expect(canvas(page).locator('g.tcg-flow-traveler')).toHaveCount(0);
  });
});

test.describe('event complete (script step 28)', () => {
  let demo: DemoProcess;
  test.beforeAll(async () => { demo = await startDemo({ scenario: { steps: 28, durationMs: 3_000 } }); });
  test.afterAll(async () => { await demo?.kill(); });

  test('standings reached: every stage done and no judge band', async ({ page }) => {
    await openConsole(page, { origin: demo.origin, token: demo.token });
    await expect(page.locator('.console-step[data-step="complete"]')).toContainText('Final', { timeout: 20_000 });
    for (const id of ['signup', 'checkin', 'round', 'M1', 'M2', 'standings']) {
      await expect(node(page, id), id).toHaveAttribute('data-state', 'done');
    }
    await expect(canvas(page).getByTestId('judge-band')).toHaveCount(0);
    await expect(page.getByTestId('needs-you-empty')).toBeVisible();
  });
});
