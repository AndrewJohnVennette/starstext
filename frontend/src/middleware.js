import { defineMiddleware } from 'astro:middleware';
import {
    DEFAULT_LANGUAGE,
    LANGUAGES,
    getDictionary,
    languageFromHeader,
} from './i18n/index.js';

// Decide the page language before anything is rendered:
//   1. the cookie set when the visitor picks a language;
//   2. otherwise the browser's Accept-Language header;
//   3. otherwise English.
// Doing this here (instead of in the browser) means the HTML already arrives
// translated: no English flash and correct content for crawlers and link
// previews. The cookie is written by the Language menu on selection.
export const onRequest = defineMiddleware(async (context, next) => {
    const cookie = context.cookies.get('lang')?.value;
    const lang = LANGUAGES.includes(cookie)
        ? cookie
        : languageFromHeader(context.request.headers.get('accept-language')) ?? DEFAULT_LANGUAGE;

    context.locals.i18n = {
        lang,
        strings: await getDictionary(lang),
    };

    const response = await next();
    // The same URL returns different HTML per cookie/header, so tell shared
    // caches not to hand one visitor's language to another.
    response.headers.append('Vary', 'Cookie, Accept-Language');
    return response;
});
