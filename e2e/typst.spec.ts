import { expect, test } from './fixtures';

test('math renders as SVG and its source opens on click', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'Inline $x^2$ here.\n\n$ sum_(i=1)^n i $\n\nend' }, folder: '/n' });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-math-inline svg')).toHaveCount(1);
  await expect(page.locator('.cb-math-display svg')).toHaveCount(1);
  await page.locator('.cb-math-inline').click();
  await expect(page.locator('.cm-line').first()).toContainText('$x^2$');
});

test('the hover highlight of inline math covers everything drawn', async ({ carbon, page }) => {
  const equations = ['$x$', '$f_(j_k)$', '$sum_(i=1)^n i/(1+x/y)$', '$vec(1,2,3,4)$', '$"xor" = \\ (lambda b. b) \\ a arrow.r_beta$'];
  await carbon.boot({ files: { '/n/a.typ': equations.join('\n\n') + '\n\nend' }, folder: '/n' });
  await page.locator('.cm-line').last().click();
  const math = page.locator('.cb-math-inline');
  await expect(math.locator('svg')).toHaveCount(equations.length);
  for (let i = 0; i < equations.length; i++) {
    await math.nth(i).hover();
    const gap = await math.nth(i).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const mark = getComputedStyle(el, '::before');
      const ink = [...el.querySelectorAll('svg use, svg .typst-shape')].map((g) => g.getBoundingClientRect());
      return {
        top: Math.min(...ink.map((r) => r.top)) - (box.top + parseFloat(mark.top)),
        bottom: box.bottom - parseFloat(mark.bottom) - Math.max(...ink.map((r) => r.bottom)),
      };
    });
    // All of it inside, and no more room than a lowercase letter leaves above itself.
    for (const side of [gap.top, gap.bottom]) {
      expect(side, equations[i]).toBeGreaterThanOrEqual(0);
      expect(side, equations[i]).toBeLessThan(8);
    }
  }
});

test('the inline math preview stays below the source and survives errors', async ({ carbon, page }) => {
  const filler = Array.from({ length: 60 }, (_, i) => `Line ${i}`).join('\n\n');
  await carbon.boot({ files: { '/n/a.typ': `${filler}\n\nText $x^2$ here.\n\n${filler}` }, folder: '/n' });
  const tip = page.locator('.cb-math-tip');
  const scroller = page.locator('.cm-scroller');
  const math = page.locator('.cb-math-inline');
  // Put the equation on the last visible line, where there is no room below it.
  await expect(async () => {
    const gap = await scroller.evaluate((el) => {
      const m = el.querySelector('.cb-math-inline');
      const gap = m ? m.getBoundingClientRect().bottom + 4 - el.getBoundingClientRect().bottom : 400;
      el.scrollTop += gap;
      return m ? Math.abs(gap) : 1e4;
    });
    expect(gap).toBeLessThan(2);
  }).toPass();
  await expect(math.locator('svg')).toHaveCount(1);
  await math.click();
  const below = async () => {
    await expect(tip.locator('svg')).toBeVisible();
    await expect
      .poll(async () => {
        const [t, s, box] = await Promise.all([tip.boundingBox(), page.locator('.cb-math-src').last().boundingBox(), scroller.boundingBox()]);
        return t!.y >= s!.y + s!.height - 1 && t!.y < s!.y + s!.height + 20 && t!.y + t!.height <= box!.y + box!.height;
      })
      .toBe(true);
  };
  await below();

  await page.keyboard.press('End');
  for (let i = 0; i < ' here.'.length + 1; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('+1/2+n');
  await below();
  await page.waitForTimeout(500);
  const before = await tip.innerHTML();
  await page.keyboard.type('ope'); // `+n` is fine, `+nope` is an unknown variable
  await page.waitForTimeout(500);
  expect((await tip.innerHTML()) === before, 'still the last version that compiled').toBe(true);
  await below();

  // Rows: below the last one, wherever the cursor is.
  for (let i = 0; i < '+nope'.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type(' \\');
  await page.keyboard.press('Enter');
  await page.keyboard.type('y');
  await below();
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft'); // into the first row
  await below();
});

test('an inline equation that never compiled shows its error', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': 'Text $nope$ here.\n\nend' }, folder: '/n' });
  await page.locator('.cb-math-inline').click();
  const tip = page.locator('.cb-math-tip');
  await expect(tip).toContainText('unknown variable');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Delete');
  await page.keyboard.type('x');
  await expect(tip.locator('svg')).toBeVisible();
});

test('typing `\\` and Enter in an equation leaves the rest of the note alone', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '\n\nText $x^2$ here.\n\n$ sum_i i $\n\nend' }, folder: '/n' });
  await page.locator('.cm-line').first().click();
  const intact = async () => {
    await expect(page.locator('.cb-math-inline svg')).toHaveCount(1);
    await expect(page.locator('.cb-math-display svg')).toHaveCount(1);
    await expect(page.locator('.cm-content')).toContainText('here.');
  };
  await page.keyboard.type('$a = b \\');
  await intact();
  await page.keyboard.press('Enter');
  await page.keyboard.type('+ c \\');
  await intact();
  await page.keyboard.press('Enter');
  await page.keyboard.type('d$');
  await intact();
  expect(await carbon.editorText()).toMatch(/^\$a = b \\\n\+ c \\\nd\$\n\nText/);
});

test('block code renders, note rules apply, errors are reported', async ({ carbon, page }) => {
  await carbon.boot({
    files: { '/n/a.typ': '#let accent = blue\n\n#table(columns: 2)[a][b]\n\n#rect(fill: accent)[ok]\n\n#nope()\n\nend' },
    folder: '/n',
  });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-block svg')).toHaveCount(2);
  await expect(page.locator('.cb-error-msg')).toContainText('unknown variable');
});

test('page preview shows pages and switches templates', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/a.typ': '= Title\n\n' + 'Lorem ipsum. '.repeat(600) }, folder: '/n' });
  await carbon.press('Mod+e');
  await expect(page.locator('.paper').first()).toBeVisible();
  const pages = await page.locator('.paper').count();
  expect(pages).toBeGreaterThan(1);
  await page.locator('.reading-template').click();
  await page.locator('.tpl-card[data-id="slides"]').click();
  await expect(page.locator('.reading-template-label')).toHaveText('Slides');
  await carbon.press('Mod+e');
  await expect(page.locator('.cm-content')).toBeVisible();
});

test('links in the page preview open in the browser, and script links nothing', async ({ carbon, page, context }) => {
  const popups: string[] = [];
  context.on('page', (p) => popups.push(p.url()));
  const link = (url: string, name: string) => `#block(link("${url}")[#text(size: 30pt)[${name}]])\n\n`;
  await carbon.boot({ files: { '/n/a.typ': link('https://example.com/a?b=c', 'Web') + link('javascript:document.title=1', 'Script') + 'end' }, folder: '/n' });
  await page.locator('.cm-line').last().click();
  // In the note itself a click is for editing.
  await page.locator('.cb-block svg a').first().click();
  await carbon.press('Mod+e');
  const links = page.locator('.paper svg a');
  await expect(links).toHaveCount(2);
  for (const n of [0, 1]) await links.nth(n).locator('rect').click();
  await expect.poll(() => carbon.fake((t) => t.opened.map((o: any) => o.args.url))).toEqual(['https://example.com/a?b=c']);
  expect(popups).toEqual([]);
  expect(await page.title()).not.toBe('1');
});

test('export writes a PDF to the chosen path', async ({ carbon, page }) => {
  await carbon.boot({ files: { '/n/Paper.typ': '= Paper\n\nBody.', '/out/.keep': '' }, folder: '/n' });
  await carbon.fake((t) => t.dialog.save.push('/out/Paper.pdf'));
  await page.locator('[data-action="export"]').click();
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  await expect(page.locator('.toast')).toContainText('PDF exported');
  expect(await carbon.fake((t) => t.readText('/out/Paper.pdf').slice(0, 5))).toBe('%PDF-');
});

test('the compiler runs in a worker, and on this thread where workers are unavailable', async ({ carbon, page }) => {
  // Bold and monospace text need fonts the compiler only reads when used.
  const files = { '/n/a.typ': 'Inline $x^2$ here.\n\n#block[*bold* `mono`]\n\nend' };
  await carbon.boot({ files, folder: '/n' });
  await expect.poll(() => page.workers().length).toBe(1);
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-math-inline svg')).toHaveCount(1);
  await expect(page.locator('.cb-block svg use')).not.toHaveCount(0);

  await page.addInitScript(() => delete (window as any).Worker);
  await page.reload();
  await expect(page.locator('#status-typst')).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  await page.locator('.cm-line').last().click();
  await expect(page.locator('.cb-block svg use')).not.toHaveCount(0);
  expect(page.workers().length).toBe(0);
});
