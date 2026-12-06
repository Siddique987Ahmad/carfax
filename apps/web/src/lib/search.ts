import type { SearchBoxTexts } from '@/components/SearchBox';
import { type Locale, localePath, translator } from '@/i18n/locales';

/** The search box's strings for one locale (only these go to the browser). */
export function searchBoxTexts(locale: Locale): SearchBoxTexts {
  const t = translator(locale);
  return {
    label: t('web.hero.searchLabel'),
    placeholder: t('web.hero.searchPlaceholder'),
    button: t('web.hero.searchButton'),
    buttonShort: t('web.search.searchShort'),
    hint: t('web.hero.searchHint'),
    examples: t('web.search.examples'),
    kindLabel: t('web.search.kindLabel'),
    plate: t('web.search.plate'),
    chassis: t('web.search.chassis'),
    invalidPlate: t('web.search.invalidPlate'),
    invalidChassis: t('web.search.invalidChassis'),
  };
}

/** Props that tie a search box to its locale. */
export const searchBoxProps = (locale: Locale) => ({
  texts: searchBoxTexts(locale),
  action: localePath(locale, '/search'),
  localise: localePath(locale, '/').replace(/\/$/, ''),
});
