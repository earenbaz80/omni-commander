import { describe, expect, it } from 'vitest';
import { translations } from '../../i18n/translations';
import { aboutLabel, shortLabel, swapPanelsLabel } from './mobileText';

describe('mobile labels', () => {
  it('drops keyboard hints from button labels', () => {
    expect(shortLabel('Copiar (F5)')).toBe('Copiar');
    expect(shortLabel('Nueva carpeta (Ctrl+Shift+N)')).toBe('Nueva carpeta');
  });

  it('keeps the words of the swap button in every language', () => {
    expect(swapPanelsLabel(translations.es.headerSwapPanels)).toContain('Intercambiar');
    expect(swapPanelsLabel(translations.ru.headerSwapPanels)).toMatch(/[А-Яа-я]/);
    expect(swapPanelsLabel(translations.de.headerSwapPanels).length).toBeGreaterThan(3);
  });

  it('shortens the about title without leaving it empty', () => {
    expect(aboutLabel('Acerca de OmniCommander Pro')).toBe('Acerca de');
    expect(aboutLabel('About OmniCommander Pro')).toBe('About');
    expect(aboutLabel('...')).toBe('...');
  });
});
