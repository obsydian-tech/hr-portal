import '@angular/compiler';
import '@angular/platform-server/init';
import { provideZonelessChangeDetection } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { renderApplication } from '@angular/platform-server';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { PLATFORM_DEMOS, PLATFORM_TABS } from './platform.content';
import { PlatformPage } from './platform.page';

/**
 * The Platform page on the server (SITE-14): it renders without a browser API, holds the page's words, its four demos and its questions in the
 * HTML, and shows every demo as the finished page: with no JavaScript (a prerendered file, a print) the first frame is the last step.
 */
async function render(): Promise<string> {
  const doc = '<!doctype html><html><head></head><body><app-platform-page></app-platform-page></body></html>';
  return renderApplication((context) => bootstrapApplication(PlatformPage, { providers: [provideZonelessChangeDetection(), provideRouter([])] }, context), { document: doc });
}

describe('the Platform page on the server', () => {
  it('holds one h1, the five tabs in order, the four demo sections and the closing band, each id once', async () => {
    const html = await render();
    expect(html.match(/<h1[\s>]/g)?.length, 'one h1').toBe(1);
    expect(html.match(/<main[\s>]/g)?.length, 'one main').toBe(1);
    expect(html).toContain('One app');
    const tabs = [...html.matchAll(/class="pp-site-subnav__link"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(tabs).toEqual(PLATFORM_TABS.map((t) => t.label));
    for (const id of [...PLATFORM_TABS.map((t) => t.id), 'demo']) expect(html.match(new RegExp(`\\sid="${id}"`, 'g'))?.length, `#${id} once`).toBe(1);
    for (const d of Object.values(PLATFORM_DEMOS)) expect(html.replace(/&#39;/g, "'"), d.title).toContain(d.title);
  });

  it('shows the hero card and the demos as the finished page, and nothing as hidden', async () => {
    const html = await render();
    expect(html).toContain('data-demo="hcard-platform"');
    expect(html).toContain('Switched on by Naleko');
    expect(html).toContain('Employee Records');
    expect(html).not.toContain('data-site-reveal');
  });

  it('has no "pepla", no "masked" and no placeholder text anywhere in the page', async () => {
    const html = (await render()).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '');
    expect(html.match(/pepla|masked|lorem|placeholder|claude/gi) ?? []).toEqual([]);
  });
});
