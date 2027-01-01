import { useSyncExternalStore } from 'react';
import { createStore } from './store';

export type TOptions = Record<string, string | number | boolean | undefined>;
export type TFunction = (key: string, options?: TOptions) => string;

// Every file in locales/ is a language, named by its file (`de.json`, `pt-BR.json`):
// adding one needs no code change. English is the source and the fallback for any
// missing key; `npm run lint` checks each file against it (scripts/check-locales.mjs).
const files = import.meta.glob<Record<string, unknown>>('../locales/*.json', { eager: true, import: 'default' });

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (typeof v === 'string') out[key] = v;
        else if (v && typeof v === 'object' && !Array.isArray(v)) Object.assign(out, flatten(v as Record<string, unknown>, key));
    }
    return out;
}

const catalogs: Record<string, Record<string, string>> = Object.fromEntries(
    Object.entries(files).map(([path, data]) => [path.slice(path.lastIndexOf('/') + 1, -'.json'.length), flatten(data)]),
);

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralCategory(lng: string, count: number): string {
    let pr = pluralRules.get(lng);
    if (!pr) {
        pr = new Intl.PluralRules(lng);
        pluralRules.set(lng, pr);
    }
    return pr.select(count);
}

/** Language codes, English first, then by name. */
export const LANGUAGES: string[] = Object.keys(catalogs).sort((a, b) =>
    a === 'en' ? -1 : b === 'en' ? 1 : languageName(a).localeCompare(languageName(b)));

const STORAGE_KEY = 'lala_language';
const RTL_LANGS = new Set(['ar', 'fa', 'he', 'ps', 'ur', 'yi']);

function matchLanguage(candidate: string | null | undefined): string | undefined {
    if (!candidate) return undefined;
    if (candidate in catalogs) return candidate;
    const base = candidate.split('-')[0];
    return base in catalogs ? base : undefined;
}

function detectLanguage(): string {
    try {
        const saved = matchLanguage(localStorage.getItem(STORAGE_KEY));
        if (saved) return saved;
    } catch { /* storage unavailable */ }
    for (const lang of navigator.languages ?? [navigator.language]) {
        const matched = matchLanguage(lang);
        if (matched) return matched;
    }
    return 'en';
}

/** A language's name in that language ("Deutsch", "Русский"), from the browser, so files carry no name. */
export function languageName(code: string): string {
    let name = code;
    try {
        name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
    } catch {
        // An unknown code: show the code.
    }
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
}

function applyDocumentLang(lng: string): void {
    document.documentElement.lang = lng;
    document.documentElement.dir = RTL_LANGS.has(lng.split('-')[0]) ? 'rtl' : 'ltr';
}

const langStore = createStore<string>(detectLanguage());
applyDocumentLang(langStore.get());

function lookup(lng: string, key: string, count?: number): string | undefined {
    const dict = catalogs[lng];
    if (!dict) return undefined;
    if (typeof count === 'number') {
        const cat = pluralCategory(lng, count);
        const hit = dict[`${key}_${cat}`] ?? dict[`${key}_other`];
        if (hit !== undefined) return hit;
    }
    return dict[key];
}

function translate(lng: string, key: string, options?: TOptions): string {
    const count = typeof options?.count === 'number' ? options.count : undefined;
    const raw = lookup(lng, key, count)
        ?? (lng !== 'en' ? lookup('en', key, count) : undefined)
        ?? (typeof options?.defaultValue === 'string' ? options.defaultValue : key);
    if (!options) return raw;
    return raw.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
        const val = options[name];
        return val === undefined ? '' : String(val);
    });
}

export interface I18nInstance {
    readonly language: string;
    readonly resolvedLanguage: string;
    changeLanguage: (lng: string) => void;
    t: TFunction;
}

const i18n: I18nInstance = {
    get language() { return langStore.get(); },
    get resolvedLanguage() { return langStore.get(); },
    changeLanguage(raw: string) {
        const lng = matchLanguage(raw) ?? 'en';
        applyDocumentLang(lng);
        try { localStorage.setItem(STORAGE_KEY, lng); } catch { /* storage unavailable */ }
        langStore.set(lng);
    },
    t(key, options) {
        return translate(langStore.get(), key, options);
    },
};

const translators = new Map<string, TFunction>();
function translatorFor(lng: string): TFunction {
    let fn = translators.get(lng);
    if (!fn) {
        fn = (key, options) => translate(lng, key, options);
        translators.set(lng, fn);
    }
    return fn;
}

export function useTranslation(): { t: TFunction; i18n: I18nInstance } {
    const lng = useSyncExternalStore(langStore.subscribe, langStore.get);
    return { t: translatorFor(lng), i18n };
}

export default i18n;
