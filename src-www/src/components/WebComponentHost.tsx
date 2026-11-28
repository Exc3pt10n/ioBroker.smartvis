import {
    importWebComponent,
    NAVIGATE_EVENT,
    type LoadedWebComponent,
    type WebComponentElement,
    type WebComponentSettings,
    type WebComponentSocket,
    type WebComponentTheme,
} from '@iobroker/web-components';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../../../src/shared/i18n';

/**
 * Zeigt eine Web-Component: lädt ihr Modul, legt das Element an und gibt ihm seine Eigenschaften
 * (socket, settings, theme, editMode – Eigenschaften, keine Attribute). Das Element füllt die Box selbst.
 * Erst nach dem Laden angelegt, damit es seine Klasse hat, wenn es die Eigenschaften bekommt.
 */
export function WebComponentHost({
    component,
    settings,
    socket,
    theme,
    editMode,
    onNavigate,
}: {
    component: LoadedWebComponent;
    settings: WebComponentSettings;
    socket: WebComponentSocket | undefined;
    theme: WebComponentTheme;
    editMode: boolean;
    /** iob-navigate: true, wenn die App die Ansicht gezeigt hat */
    onNavigate?: (view: string) => boolean;
}): React.JSX.Element {
    const tag = component.manifest.tag;
    const mount = useRef<HTMLDivElement>(null);
    const element = useRef<WebComponentElement | null>(null);
    // Schon geladen (z. B. nach dem Umsortieren neu eingehängt): sofort zeichnen
    const [ready, setReady] = useState(() => !!window.customElements.get(tag));
    const [error, setError] = useState('');

    useEffect(() => {
        if (ready) {
            return;
        }
        let active = true;
        importWebComponent(component).then(
            () => active && setReady(true),
            (e: unknown) => {
                const message = (e as Error)?.message || String(e);
                console.error(`SmartVis: cannot load web component <${tag}>: ${message}`);
                if (active) {
                    setError(message);
                }
            },
        );
        return () => {
            active = false;
        };
    }, [component, tag, ready]);

    // Neue Einstellungen nur bei geändertem Inhalt (das Model kommt bei jeder Änderung neu)
    const settingsKey = JSON.stringify(settings);
    const props = useRef({ settings, socket, theme, editMode });
    useLayoutEffect(() => {
        props.current = { settings, socket, theme, editMode };
    });

    useLayoutEffect(() => {
        const box = mount.current;
        if (!ready || !box) {
            return;
        }
        const el = document.createElement(tag) as WebComponentElement;
        // Socket zuerst: das Element kann abonnieren, sobald es seine Einstellungen hat
        el.socket = props.current.socket ?? null;
        el.settings = props.current.settings;
        el.theme = props.current.theme;
        el.editMode = props.current.editMode;
        box.appendChild(el);
        element.current = el;
        return () => {
            el.remove();
            element.current = null;
        };
    }, [ready, tag]);

    useEffect(() => {
        if (element.current) {
            element.current.settings = JSON.parse(settingsKey) as WebComponentSettings;
        }
    }, [settingsKey]);
    useEffect(() => {
        if (element.current) {
            element.current.socket = socket ?? null;
        }
    }, [socket]);
    useEffect(() => {
        if (element.current) {
            element.current.theme = theme;
        }
    }, [theme]);
    useEffect(() => {
        if (element.current) {
            element.current.editMode = editMode;
        }
    }, [editMode]);

    useEffect(() => {
        const box = mount.current;
        if (!box || !onNavigate) {
            return;
        }
        const handler = (e: Event): void => {
            const view = (e as CustomEvent<{ view?: unknown } | undefined>).detail?.view;
            if (typeof view === 'string' && onNavigate(view)) {
                e.preventDefault();
            }
        };
        box.addEventListener(NAVIGATE_EVENT, handler);
        return () => box.removeEventListener(NAVIGATE_EVENT, handler);
    }, [onNavigate]);

    return (
        <div className="wc">
            <div
                ref={mount}
                className="wc__mount"
            />
            {!ready && !error && (
                <span
                    className="wc__state"
                    role="status"
                >
                    {t('Loading …')}
                </span>
            )}
            {error && (
                <span
                    className="wc__state wc__state--error"
                    title={error}
                >
                    {t('Could not load the component')}
                </span>
            )}
        </div>
    );
}
