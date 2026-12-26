import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from '../../lib/i18n';
import { searchMessages } from '../../lib/api';
import { jumpTo } from '../../lib/textChat';
import { useNameResolver } from '../../lib/presence';
import { avatarColorForIdentity } from '../../lib/avatarUtils';
import { useDismiss } from '../../hooks/useDismiss';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { ChatMessage } from '../../lib/types';
import { ChatText } from '../../ui/ChatText';

const POPOVER_WIDTH = 360;
const DEBOUNCE_MS = 250;

function SearchGlyph({ size = 15 }: { size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <line x1="20" y1="20" x2="16.65" y2="16.65" />
        </svg>
    );
}

interface SearchResultsState {
    query: string;
    messages: ChatMessage[];
    more: boolean;
    loading: boolean;
    error: boolean;
}

/** Search field in the text chat header (button + popover on phones). */
export function SearchControl({ channel, myIdentity }: { channel: string; myIdentity?: string }) {
    const { t } = useTranslation();
    const isPhone = useMediaQuery('(max-width: 640px)');
    const wrapRef = useRef<HTMLDivElement>(null);
    const popoverRef = useRef<HTMLDivElement>(null);
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState(false);
    const [anchor, setAnchor] = useState<DOMRect | null>(null);
    const [missing, setMissing] = useState<string | null>(null);
    const [results, setResults] = useState<SearchResultsState>({ query: '', messages: [], more: false, loading: false, error: false });
    const seqRef = useRef(0);
    const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

    useEffect(() => {
        seqRef.current += 1;
        clearTimeout(timerRef.current);
        setQuery('');
        setOpen(false);
        setMissing(null);
        setResults({ query: '', messages: [], more: false, loading: false, error: false });
    }, [channel]);

    const runSearch = useCallback(async (raw: string) => {
        const trimmed = raw.trim();
        if (!trimmed) {
            seqRef.current += 1;
            setResults({ query: '', messages: [], more: false, loading: false, error: false });
            setMissing(null);
            return;
        }
        const seq = ++seqRef.current;
        setResults(prev => ({ ...prev, query: trimmed, loading: true, error: false }));
        setMissing(null);
        try {
            const res = await searchMessages(channel, trimmed);
            if (seq !== seqRef.current) return;
            setResults({ query: trimmed, messages: res.messages, more: res.more, loading: false, error: false });
        } catch {
            if (seq !== seqRef.current) return;
            setResults({ query: trimmed, messages: [], more: false, loading: false, error: true });
        }
    }, [channel]);

    useEffect(() => {
        clearTimeout(timerRef.current);
        const trimmed = query.trim();
        if (!trimmed) {
            seqRef.current += 1;
            setResults({ query: '', messages: [], more: false, loading: false, error: false });
            return;
        }
        timerRef.current = setTimeout(() => { void runSearch(trimmed); }, DEBOUNCE_MS);
        return () => clearTimeout(timerRef.current);
    }, [query, runSearch]);

    const close = useCallback(() => setOpen(false), []);
    const handleDismiss = useCallback(() => setOpen(false), []);
    useDismiss(popoverRef, handleDismiss, open);

    const updateAnchor = useCallback(() => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (rect) setAnchor(rect);
    }, []);

    useEffect(() => {
        if (!open) return;
        updateAnchor();
        window.addEventListener('resize', updateAnchor);
        return () => window.removeEventListener('resize', updateAnchor);
    }, [open, updateAnchor]);

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        clearTimeout(timerRef.current);
        if (!query.trim()) return;
        updateAnchor();
        setOpen(true);
        void runSearch(query);
    };

    const handleJump = async (id: string) => {
        if (await jumpTo(channel, id)) {
            setOpen(false);
        } else {
            setMissing(id);
        }
    };

    const clear = () => {
        setQuery('');
        setMissing(null);
        if (!isPhone) setOpen(false);
    };

    const showPopover = open && anchor && (isPhone || query.trim().length > 0);
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - 16);
    const left = anchor ? Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)) : 8;

    return (
        <div ref={wrapRef} className="tc-search-wrap">
            {isPhone ? (
                <button
                    type="button"
                    className={`tc-header-btn${open ? ' active' : ''}`}
                    title={t('chat.search')}
                    aria-label={t('chat.search')}
                    aria-expanded={open}
                    onClick={(e) => {
                        setAnchor(e.currentTarget.getBoundingClientRect());
                        setOpen(v => !v);
                    }}
                >
                    <SearchGlyph size={17} />
                </button>
            ) : (
                <form className="tc-search" onSubmit={handleSubmit} role="search">
                    <SearchGlyph size={14} />
                    <input
                        className="tc-search-input"
                        type="text"
                        value={query}
                        maxLength={200}
                        placeholder={t('chat.searchPlaceholder')}
                        aria-label={t('chat.search')}
                        onFocus={() => {
                            updateAnchor();
                            if (query.trim()) setOpen(true);
                        }}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            updateAnchor();
                            setOpen(!!e.target.value.trim());
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.stopPropagation();
                                clear();
                                (e.currentTarget as HTMLInputElement).blur();
                            }
                        }}
                    />
                    {query && (
                        <button type="button" className="tc-search-clear" onClick={clear} title={t('chat.searchClear')} aria-label={t('chat.searchClear')}>
                            ×
                        </button>
                    )}
                </form>
            )}

            {showPopover && createPortal(
                <div
                    ref={popoverRef}
                    className="tc-pins tc-search-pop"
                    style={{ top: anchor.bottom + 6, left, width }}
                    role="dialog"
                    aria-label={t('chat.searchResults')}
                >
                    {isPhone ? (
                        <form className="tc-search-pop-form" onSubmit={handleSubmit} role="search">
                            <input
                                autoFocus
                                className="input tc-search-pop-input"
                                type="text"
                                value={query}
                                maxLength={200}
                                placeholder={t('chat.searchPlaceholder')}
                                aria-label={t('chat.search')}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}
                            />
                        </form>
                    ) : (
                        <div className="tc-pins-head tc-search-head">
                            <span>{t('chat.searchResults')}</span>
                            {!results.loading && !results.error && results.query && (
                                <span className="tc-search-count">
                                    {results.more ? `${results.messages.length}+` : results.messages.length}
                                </span>
                            )}
                        </div>
                    )}
                    <SearchResultsList
                        results={results}
                        myIdentity={myIdentity}
                        missing={missing}
                        hasQuery={!!query.trim()}
                        onJump={handleJump}
                        onRetry={() => void runSearch(query)}
                    />
                </div>,
                document.body,
            )}
        </div>
    );
}

function SearchResultsList({
    results, myIdentity, missing, hasQuery, onJump, onRetry,
}: {
    results: SearchResultsState;
    myIdentity?: string;
    missing: string | null;
    hasQuery: boolean;
    onJump: (id: string) => Promise<void>;
    onRetry: () => void;
}) {
    const { t } = useTranslation();
    const resolveName = useNameResolver();

    return (
        <div className="tc-pins-list">
            {!hasQuery && <p className="tc-pins-empty">{t('chat.searchPlaceholder')}</p>}
            {hasQuery && results.loading && <div className="tc-loading" role="status" aria-label={t('chat.loading')} />}
            {hasQuery && !results.loading && results.error && (
                <p className="tc-pins-empty">
                    {t('chat.searchFailed')} <button type="button" className="tc-retry" onClick={onRetry}>{t('chat.retry')}</button>
                </p>
            )}
            {hasQuery && !results.loading && !results.error && results.messages.length === 0 && (
                <p className="tc-pins-empty">{t('chat.searchEmpty')}</p>
            )}
            {!results.loading && !results.error && results.messages.map(m => {
                const name = resolveName(m.identity) ?? m.name;
                return (
                    <div
                        key={m.id}
                        role="button"
                        tabIndex={0}
                        className="tc-pin"
                        onClick={(e) => { if (!(e.target as HTMLElement).closest('a, button, [role="button"]:not(.tc-pin)')) void onJump(m.id); }}
                        onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); void onJump(m.id); } }}
                    >
                        <span className="tc-pin-head">
                            <span className="tc-pin-name" style={{ color: avatarColorForIdentity(m.identity) }}>{name}</span>
                            <span className="tc-msg-time">{new Date(m.at).toLocaleDateString()}</span>
                        </span>
                        <span className="tc-pin-text">
                            {m.text ? <ChatText text={m.text} myIdentity={myIdentity} /> : (m.attachments?.[0]?.name ?? t('chat.attachmentOnly'))}
                        </span>
                        {missing === m.id && <span className="tc-pin-missing">{t('chat.resultOutsideHistory')}</span>}
                    </div>
                );
            })}
            {hasQuery && !results.loading && !results.error && results.more && (
                <p className="tc-search-more">{t('chat.searchMore')}</p>
            )}
        </div>
    );
}
