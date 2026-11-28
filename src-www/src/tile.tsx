/**
 * tile.html: eine Web-Component über die ganze Seite – für die WebView der nativen Apps (Kotlin, Swift) und iframes.
 *
 * Die App öffnet `tile.html#<JSON>` (URL-kodiert) mit { adapter, tag, settings, theme, editMode, language } aus der
 * Kachel des Models und kann das später per postMessage({ type: 'smartvis-tile', … }) ändern. Die Seite verbindet sich
 * selbst mit web (wie die Web-App) und meldet ready, error und navigate an die App zurück. Vertrag: DEVELOPMENT.md.
 */
import { Connection } from '@iobroker/socket-client';
import {
    getDefaultSettings,
    getSettingTypes,
    getWebComponentSources,
    loadWebComponents,
    toSettings,
    toWebComponentTheme,
    type LoadedWebComponent,
} from '@iobroker/web-components';
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { setLanguage, t, toLanguage } from '../../src/shared/i18n';
import { WebComponentHost } from './components/WebComponentHost';
import { instanceId } from './web';

/** Was die App der Seite gibt */
export interface TileRequest {
    adapter: string;
    tag: string;
    settings?: Record<string, unknown>;
    /** 'light', 'dark' oder ein Theme-Objekt (@iobroker/web-components); ohne Angabe nach dem Farbschema */
    theme?: unknown;
    editMode?: boolean;
    language?: string;
}

/** Was die Seite der App meldet */
export type TileEvent =
    | { type: 'ready'; adapter: string; tag: string }
    | { type: 'error'; message: string }
    | { type: 'navigate'; view: string };

declare global {
    interface Window {
        /** iOS: WKScriptMessageHandler "smartvis" */
        webkit?: { messageHandlers?: { smartvis?: { postMessage: (message: unknown) => void } } };
        /** Android: `@JavascriptInterface` "SmartVisAndroid" */
        SmartVisAndroid?: { postMessage: (json: string) => void };
    }
}

function notify(event: TileEvent): void {
    if (window.webkit?.messageHandlers?.smartvis) {
        window.webkit.messageHandlers.smartvis.postMessage(event);
    } else if (window.SmartVisAndroid) {
        window.SmartVisAndroid.postMessage(JSON.stringify(event));
    } else if (window.parent !== window) {
        // Nur an eine einbettende Seite derselben Herkunft (web), nicht an jede beliebige
        window.parent.postMessage({ source: 'smartvis-tile', ...event }, window.location.origin);
    }
}

function readHash(): TileRequest | undefined {
    try {
        const raw = decodeURIComponent(window.location.hash.replace(/^#/, ''));
        const data = raw ? (JSON.parse(raw) as Partial<TileRequest>) : undefined;
        return data && typeof data.adapter === 'string' && typeof data.tag === 'string'
            ? (data as TileRequest)
            : undefined;
    } catch {
        return undefined;
    }
}

const socket = new Connection({
    name: 'smartvis-tile',
    port: window.location.port,
    onError: (e: unknown) => console.warn('SmartVis tile socket:', e),
});

/**
 * Manifest der Komponente vom Adapter lesen (nur dieser Adapter) – nur, wenn die SmartVis-Instanz der Seite
 * ("?instance=N", sonst smartvis.0) Web-Components anderer Adapter erlaubt, wie in der Web-App
 */
async function findComponent(adapter: string, tag: string): Promise<LoadedWebComponent> {
    await socket.waitForFirstConnection();
    const instance = await socket.getObject(`system.adapter.${instanceId()}`);
    if ((instance?.native as { webComponents?: unknown } | undefined)?.webComponents !== true) {
        throw new Error(t('Web components of other adapters are not allowed in the instance settings.'));
    }
    const prefix = `system.adapter.${adapter}.`;
    const instances = await socket.getObjectViewSystem('instance', prefix, `${prefix}香`);
    const components = await loadWebComponents(getWebComponentSources(Object.values(instances), document.baseURI));
    const component = components.find(c => c.manifest.tag === tag);
    if (!component) {
        throw new Error(`${adapter} has no web component <${tag}>`);
    }
    return component;
}

function TilePage(): React.JSX.Element {
    const [request, setRequest] = useState<TileRequest | undefined>(readHash);
    const [component, setComponent] = useState<LoadedWebComponent>();
    const [error, setError] = useState('');
    const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

    useEffect(() => {
        const onMessage = (e: MessageEvent): void => {
            // Nur von der einbettenden Seite derselben Herkunft; die nativen Apps ändern den Hash
            if (window.parent === window || e.source !== window.parent || e.origin !== window.location.origin) {
                return;
            }
            const data = e.data as (Partial<TileRequest> & { type?: unknown }) | null;
            if (data?.type === 'smartvis-tile') {
                setRequest(current => ({ ...(current as TileRequest), ...data }));
            }
        };
        const onHash = (): void => setRequest(readHash());
        const media = window.matchMedia('(prefers-color-scheme: dark)');
        const onScheme = (): void => setDark(media.matches);
        window.addEventListener('message', onMessage);
        window.addEventListener('hashchange', onHash);
        media.addEventListener('change', onScheme);
        return () => {
            window.removeEventListener('message', onMessage);
            window.removeEventListener('hashchange', onHash);
            media.removeEventListener('change', onScheme);
        };
    }, []);

    const adapter = request?.adapter;
    const tag = request?.tag;
    const themeKey = JSON.stringify(request?.theme ?? null);
    const theme = useMemo(
        () => toWebComponentTheme((JSON.parse(themeKey) as unknown) ?? (dark ? 'dark' : 'light')),
        [themeKey, dark],
    );
    useEffect(() => {
        if (!adapter || !tag) {
            return;
        }
        let active = true;
        findComponent(adapter, tag).then(
            found => {
                if (active) {
                    setComponent(found);
                    setError('');
                    notify({ type: 'ready', adapter, tag });
                }
            },
            (e: unknown) => {
                const message = (e as Error)?.message || String(e);
                if (active) {
                    setError(message);
                    notify({ type: 'error', message });
                }
            },
        );
        return () => {
            active = false;
        };
    }, [adapter, tag]);

    if (request?.language) {
        setLanguage(toLanguage(request.language));
    }
    if (!request) {
        return <p style={{ padding: 12 }}>Missing tile: tile.html#{'{"adapter":"…","tag":"…"}'}</p>;
    }
    if (error || !component) {
        return <p style={{ padding: 12, opacity: 0.7 }}>{error || '…'}</p>;
    }
    const settings = toSettings(getSettingTypes(component.manifest), {
        ...getDefaultSettings(component.manifest),
        ...request.settings,
    });
    return (
        <WebComponentHost
            component={component}
            settings={settings}
            socket={socket}
            theme={theme}
            editMode={!!request.editMode}
            onNavigate={view => {
                notify({ type: 'navigate', view });
                return true;
            }}
        />
    );
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <TilePage />
    </StrictMode>,
);
