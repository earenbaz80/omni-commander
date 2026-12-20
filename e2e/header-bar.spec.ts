import { test, expect, type Page } from './support/appTest';
import { seedSettings } from './support/settings';
import { BOOT_TIMEOUT_MS } from './support/boot';

/**
 * The header's pull-down menus and its fullscreen button, the two things the
 * packaged window got wrong together.
 *
 * The menus used to sit inside an `overflow-x-auto` container, so the dropdown
 * was in the DOM and Playwright could still click its entries — click scrolls a
 * clipped element into view — while a person saw nothing. The hit test below
 * checks what is painted at the first item's centre, so a clipped dropdown
 * fails even though it has a size and is not `display: none`.
 *
 * With hover-open enabled, moving onto a title opens its menu; clicking that
 * same title must confirm it instead of toggling it shut under the pointer.
 *
 * The fullscreen button used to call the HTML Fullscreen API, which the session
 * denies; the window only enters fullscreen when the renderer asks the main
 * process. That bridge only exists in Electron, so the native case runs against
 * the packaged app (`OMNI_PACKAGED_APP` plus `playwright.packaged.config.ts`)
 * and is skipped in the browser suite.
 */

// Pin the UI language so the labels driven below don't move with the default.
test.beforeEach(async ({ page }) => {
  await seedSettings(page, { language: 'es' });
});

async function boot(page: Page) {
  await page.goto('/');
  await expect(page.locator('[data-name]').first()).toBeVisible({ timeout: BOOT_TIMEOUT_MS });
}

test('the header menu opens a dropdown that is actually painted, not clipped', async ({ page }) => {
  test.setTimeout(120000);
  await boot(page);

  const title = page.getByRole('button', { name: 'Izquierda', exact: true }).first();
  await title.click();

  const dropdown = page.locator('.nc-menu-dropdown');
  await expect(dropdown).toHaveCount(1);
  await expect(dropdown).toBeVisible();

  const hit = await dropdown.evaluate((menu) => {
    const first = menu.querySelector('button');
    if (!first) return { found: false } as const;
    const rect = first.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const target = document.elementFromPoint(x, y);
    return {
      found: true as const,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      hitInsideMenu: Boolean(target && (target === menu || menu.contains(target))),
      hit: target ? target.tagName.toLowerCase() : null,
    };
  });

  expect(hit.found, 'the dropdown has no menu item to paint').toBe(true);
  if (!hit.found) return;
  expect(hit.width).toBeGreaterThan(0);
  expect(hit.height).toBeGreaterThan(0);
  expect(hit.left, 'the first item starts left of the window').toBeGreaterThanOrEqual(0);
  expect(hit.top, 'the first item starts above the window').toBeGreaterThanOrEqual(0);
  expect(hit.left + hit.width, 'the first item ends right of the window').toBeLessThanOrEqual(hit.viewportWidth);
  expect(hit.top + hit.height, 'the first item ends below the window').toBeLessThanOrEqual(hit.viewportHeight);
  expect(
    hit.hitInsideMenu,
    `the first item is clipped or covered: elementFromPoint returned ${hit.hit ?? 'nothing'}`,
  ).toBe(true);
});

test('a menu opened by hover stays open when its title is clicked', async ({ page }) => {
  test.setTimeout(120000);
  await seedSettings(page, { language: 'es', menuBarHoverOpen: true });
  await boot(page);

  const title = page.getByRole('button', { name: 'Izquierda', exact: true }).first();
  await title.hover();

  const dropdown = page.locator('.nc-menu-dropdown');
  await expect(dropdown).toHaveCount(1);
  await expect(dropdown).toBeVisible();

  // The pointer is already over the title when the click lands. It confirms
  // what hover opened; it must not toggle the menu shut.
  await title.click();
  await expect(dropdown).toHaveCount(1);
  await expect(dropdown).toBeVisible();
});

test.describe('native Electron fullscreen', () => {
  test.skip(!process.env.OMNI_PACKAGED_APP, 'native fullscreen needs the packaged Electron app');
  test.skip(process.platform !== 'win32', 'the native fullscreen check runs on the Windows product');

  test('the fullscreen button toggles the native Electron window', async ({ page }) => {
    test.setTimeout(120000);
    await boot(page);

    const bridge = await page.evaluate(() => {
      const api = (
        window as unknown as {
          electronAPI?: { isElectron?: boolean; toggleFullscreen?: unknown; isFullscreen?: unknown };
        }
      ).electronAPI;
      return {
        isElectron: api?.isElectron === true,
        toggle: typeof api?.toggleFullscreen === 'function',
        state: typeof api?.isFullscreen === 'function',
      };
    });
    expect(bridge, 'the packaged window did not expose the fullscreen bridge').toEqual({
      isElectron: true,
      toggle: true,
      state: true,
    });

    const nativeFullscreen = () =>
      page.evaluate(async () => {
        const api = (window as unknown as { electronAPI?: { isFullscreen?: () => Promise<boolean> } }).electronAPI;
        return api?.isFullscreen ? api.isFullscreen() : false;
      });

    expect(await nativeFullscreen(), 'the window started in fullscreen').toBe(false);

    await page.getByTitle('Modo Pantalla Completa').click();
    await expect.poll(nativeFullscreen, { timeout: 15000 }).toBe(true);
    await expect(page.getByTitle('Salir de Pantalla Completa')).toBeVisible({ timeout: 15000 });
    expect(
      await page.evaluate(() => document.fullscreenElement === null),
      'fullscreen came from the HTML API instead of the native window',
    ).toBe(true);

    await page.getByTitle('Salir de Pantalla Completa').click();
    await expect.poll(nativeFullscreen, { timeout: 15000 }).toBe(false);
    await expect(page.getByTitle('Modo Pantalla Completa')).toBeVisible({ timeout: 15000 });
  });
});
