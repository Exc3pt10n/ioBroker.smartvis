import { getText, resolveManifestUrl, type LoadedWebComponent } from '@iobroker/web-components';
import { useEffect, useMemo, useRef } from 'react';
import { getLanguage, t, tn } from '../../../src/shared/i18n';
import { adapterTitle, componentName, type ComponentAdapter } from '../webComponents';

interface Group {
    adapter: string;
    title: string;
    icon?: string;
    /** Komponenten, die zur Suche passen */
    matches: LoadedWebComponent[];
}

function componentIcon(component: LoadedWebComponent | undefined): string | undefined {
    return component ? resolveManifestUrl(component.manifest.icon, component.url) : undefined;
}

function componentDescription(component: LoadedWebComponent): string {
    return getText(component.manifest.description, getLanguage());
}

/** Passt die Komponente zur Suche (Name, Beschreibung, Tag oder Adapter)? */
function matchesQuery(component: LoadedWebComponent, adapterName: string, query: string): boolean {
    return (
        !query ||
        [
            componentName(component),
            componentDescription(component),
            component.manifest.tag,
            component.adapter,
            adapterName,
        ]
            .join('\n')
            .toLowerCase()
            .includes(query)
    );
}

function Icon({ src, className }: { src?: string; className: string }): React.JSX.Element {
    return (
        <span
            className={className}
            aria-hidden="true"
        >
            {src ? (
                <img
                    src={src}
                    alt=""
                    loading="lazy"
                />
            ) : (
                '🧩'
            )}
        </span>
    );
}

/**
 * Auswahl einer Web-Component wie in devices: links die Adapter (auf dem Handy als Leiste oben), rechts die
 * Komponenten je Adapter als Karten. Die Suche steht in der Kopfzeile des Fensters.
 */
export function ComponentPicker({
    components,
    adapters,
    query,
    adapter,
    onAdapter,
    onPick,
}: {
    components: LoadedWebComponent[];
    adapters: Record<string, ComponentAdapter> | undefined;
    query: string;
    /** Gewählter Adapter, sonst alle */
    adapter: string | undefined;
    onAdapter: (adapter: string | undefined) => void;
    onPick: (component: LoadedWebComponent) => void;
}): React.JSX.Element {
    const search = query.trim().toLowerCase();
    const groups = useMemo<Group[]>(() => {
        const byAdapter = new Map<string, LoadedWebComponent[]>();
        for (const component of components) {
            byAdapter.set(component.adapter, [...(byAdapter.get(component.adapter) || []), component]);
        }
        return [...byAdapter]
            .map(([name, list]) => {
                const title = adapterTitle(adapters, name);
                return {
                    adapter: name,
                    title,
                    icon: adapters?.[name]?.icon || componentIcon(list[0]),
                    matches: list.filter(c => matchesQuery(c, title, search)),
                };
            })
            .sort((a, b) => a.title.localeCompare(b.title, getLanguage()));
    }, [components, adapters, search]);
    const total = groups.reduce((n, g) => n + g.matches.length, 0);
    const shown = groups.filter(g => (!adapter || g.adapter === adapter) && g.matches.length);

    // Nach einem Wechsel des Adapters oben beginnen
    const main = useRef<HTMLDivElement>(null);
    useEffect(() => {
        main.current?.scrollTo({ top: 0 });
    }, [adapter]);

    return (
        <div className="wcpick">
            <nav
                className="wcpick__nav"
                aria-label={t('Adapters')}
            >
                <button
                    type="button"
                    className="wcpick__navitem"
                    aria-pressed={!adapter}
                    onClick={() => onAdapter(undefined)}
                >
                    <span
                        className="wcpick__navicon wcpick__navicon--all"
                        aria-hidden="true"
                    >
                        ▦
                    </span>
                    <span className="wcpick__navname">{t('All components')}</span>
                    <span className="wcpick__count">{total}</span>
                </button>
                <h3 className="wcpick__navhead">{t('From adapters')}</h3>
                {groups.map(g => (
                    <button
                        key={g.adapter}
                        type="button"
                        className={`wcpick__navitem${g.matches.length ? '' : ' is-empty'}`}
                        aria-pressed={adapter === g.adapter}
                        title={g.title}
                        onClick={() => onAdapter(g.adapter)}
                    >
                        <Icon
                            src={g.icon}
                            className="wcpick__navicon"
                        />
                        <span className="wcpick__navname">{g.title}</span>
                        <span className="wcpick__count">{g.matches.length}</span>
                    </button>
                ))}
            </nav>
            <div
                ref={main}
                className="wcpick__main"
            >
                {!shown.length && adapter && total > 0 ? (
                    // Die Suche trifft nur Komponenten anderer Adapter
                    <p className="hint hint--static">
                        {t('Nothing found at {adapter}.', { adapter: adapterTitle(adapters, adapter) })}{' '}
                        <button
                            type="button"
                            className="linkbutton"
                            onClick={() => onAdapter(undefined)}
                        >
                            {tn(total, 'Show {n} match of all adapters', 'Show {n} matches of all adapters')}
                        </button>
                    </p>
                ) : (
                    !shown.length && <p className="hint hint--static">{t('Nothing found')}</p>
                )}
                {shown.map(g => (
                    <section
                        key={g.adapter}
                        className="wcpick__group"
                    >
                        <h3 className="wcpick__grouphead">
                            <Icon
                                src={g.icon}
                                className="wcpick__groupicon"
                            />
                            {g.title}
                            <span className="wcpick__count">{g.matches.length}</span>
                        </h3>
                        <ul className="wcpick__grid">
                            {g.matches.map(component => {
                                const description = componentDescription(component);
                                return (
                                    <li key={component.manifest.tag}>
                                        <button
                                            type="button"
                                            className="wcpick__card"
                                            onClick={() => onPick(component)}
                                        >
                                            <Icon
                                                src={componentIcon(component) || g.icon}
                                                className="wcpick__icon"
                                            />
                                            <span className="wcpick__text">
                                                <span className="wcpick__name">{componentName(component)}</span>
                                                {description && <span className="wcpick__desc">{description}</span>}
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </section>
                ))}
            </div>
        </div>
    );
}
