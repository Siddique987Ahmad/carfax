import type { AccountTexts } from '@/components/AccountMenu';
import type { LoginTexts } from '@/components/LoginDialog';
import { type Locale, translator } from '@/i18n/locales';

/** The sign-in step's strings for one locale (web/08); placeholders are filled in the browser. */
export function loginTexts(locale: Locale): LoginTexts {
  const t = translator(locale);
  return {
    title: t('web.login.title'),
    intro: t('web.login.intro'),
    phone: t('web.login.phone'),
    sendCode: t('web.login.sendCode'),
    codeSent: t('web.login.codeSent', { phone: '{phone}' }),
    code: t('web.login.code'),
    confirm: t('web.login.confirm'),
    changeNumber: t('web.login.changeNumber'),
    smsInstead: t('web.login.smsInstead'),
    sending: t('web.login.sending'),
    errors: {
      phone: t('web.login.errors.phone'),
      wrongCode: t('web.login.errors.wrongCode', { left: '{left}' }),
      expired: t('web.login.errors.expired'),
      tooMany: t('web.login.errors.tooMany', { minutes: '{minutes}' }),
      blocked: t('web.login.errors.blocked'),
      network: t('web.login.errors.network'),
      generic: t('web.login.errors.generic'),
    },
  };
}

export function accountTexts(locale: Locale): AccountTexts {
  const t = translator(locale);
  return {
    signedInAs: t('web.account.signedInAs', { phone: '{phone}' }),
    myReports: t('web.account.myReports'),
    logout: t('web.account.logout'),
    menu: t('web.account.menu'),
  };
}
