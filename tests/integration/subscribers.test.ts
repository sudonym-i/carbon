/** What the app does with each edit besides CodeMirror: word count, outline, autosave. */
import { describe, expect, it } from 'vitest';
import { bootApp, until } from '../support/app';

const files = { '/n/a.typ': '= A\n\none two\n', '/n/b.typ': '= B\n\n== B2\n\nthree four five six\n' };
const words = () => document.querySelector('#status-words')!.textContent;
const outlineTitles = () => [...document.querySelectorAll('#panel-outline .outline-item .tree-label')].map((e) => e.textContent);
const showOutline = () => document.querySelector<HTMLElement>('[data-tab="outline"]')!.click();

describe('per-edit subscribers', () => {
  it('word count follows typing once it pauses, and switches with the note at once', async () => {
    const app = await bootApp({ folder: '/n', files });
    expect(words()).toBe('3 words');
    app.type(' four five');
    expect(words()).toBe('3 words'); // not recounted per keystroke
    await until(() => words() === '5 words', { message: 'recount' });
    await app.notes.openNote('b.typ');
    expect(words()).toBe('6 words');
  });

  it('outline is not parsed while hidden and catches up when shown', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('\n== Hidden\n');
    await new Promise((r) => setTimeout(r, 300));
    expect(outlineTitles()).not.toContain('Hidden');
    showOutline();
    expect(outlineTitles()).toEqual(['A', 'Hidden']);
    app.type('\n== Later\n');
    await until(() => outlineTitles().includes('Later'), { message: 'outline update' });
    await app.notes.openNote('b.typ');
    expect(outlineTitles()).toEqual(['B', 'B2']);
  });

  it('outline keeps its rows when only positions move, and jumps to the moved heading', async () => {
    const app = await bootApp({ folder: '/n', files });
    showOutline();
    const row = document.querySelectorAll<HTMLElement>('#panel-outline .outline-item')[0];
    app.type('inserted before\n', 0);
    await new Promise((r) => setTimeout(r, 300));
    expect(document.querySelectorAll('#panel-outline .outline-item')[0]).toBe(row);
    row.click();
    expect(app.view().state.selection.main.head).toBe('inserted before\n'.length);
  });

  it('autosave writes the latest text to the note that was edited', async () => {
    const app = await bootApp({ folder: '/n', files });
    app.type('x');
    app.type('y');
    await app.notes.openNote('b.typ'); // flushes a.typ
    expect(app.fake.fs.readText('/n/a.typ')).toBe('= A\n\none two\nxy');
    expect(app.fake.fs.readText('/n/b.typ')).toBe('= B\n\n== B2\n\nthree four five six\n');
  });
});
