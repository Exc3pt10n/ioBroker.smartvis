import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { getLanguage, t } from '../../src/shared/i18n';
import { Icon } from './components/Icon';
import { Toast } from './components/Toast';
import { motionAllowed } from './motion';
import { useConnection } from './connection';
import { AddTileContext, DetailContext, type TilePlace } from './detail';
import { EditContext } from './editing';
import { EditDeviceSheet } from './views/EditSheets';
import { AddTileSheet, EditActionSheet, EditTileSheet } from './views/TileSheets';
import { DeviceDetail } from './views/DeviceDetail';
import { EnergyView } from './views/EnergyView';
import { HomeView } from './views/HomeView';
import { MoreView } from './views/MoreView';
import { RoomView } from './views/RoomView';
import { RoomsView } from './views/RoomsView';
import { SecurityView } from './views/SecurityView';
import { ShutterView } from './views/ShutterView';

/** Einfaches Hash-Routing: #/home, #/rooms, #/rooms/<id>, #/more */
function readRoute(): string[] {
    return window.location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
}

/**
 * Seitenwechsel weich überblenden (View Transitions, Safari ab iOS 18, Chrome, Edge): Die alte Seite wird als
 * Bild festgehalten, die neue in einem Schritt fertig aufgebaut und dann eingeblendet – ohne Zwischenzustände.
 * Ohne Unterstützung oder bei abgeschalteten Animationen wird sofort gewechselt.
 */
function withTransition(update: () => void): void {
    const doc = document as Document & {
        startViewTransition?: (cb: () => void) => { finished: Promise<unknown> };
    };
    if (typeof doc.startViewTransition === 'function' && motionAllowed()) {
        // Übergangs-Namen nur während des Wechsels (sie machen den Inhalt zu einer eigenen Ebene, unter der
        // sonst z. B. geöffnete Fenster der Seite hinter der Navigationsleiste lägen)
        const root = document.documentElement;
        root.classList.add('is-navigating');
        const transition = doc.startViewTransition(() => flushSync(update));
        void transition.finished.finally(() => root.classList.remove('is-navigating'));
    } else {
        update();
    }
}

/** Nächster Verlaufs-Schritt kommt von unserem Zurück-Knopf (soll überblendet werden, die Wisch-Geste nicht) */
let animateNextPop = false;

/** Zurück mit Überblendung */
export function animatedBack(): void {
    animateNextPop = true;
    history.back();
}

/** Scroll-Position je Seite, damit "Zurück" (und Tab-Wechsel) dort weitermacht, wo man war */
const scrollPositions = new Map<string, number>();

function useRoute(): [string[], (path: string) => void] {
    const [route, setRoute] = useState(readRoute);
    useEffect(() => {
        // Wiederherstellen übernehmen wir selbst (der Browser kennt die Höhe der neuen Seite noch nicht)
        if ('scrollRestoration' in history) {
            history.scrollRestoration = 'manual';
        }
        const onChange = (): void => {
            const update = (): void =>
                setRoute(prev => {
                    const next = readRoute();
                    return next.join('/') === prev.join('/') ? prev : next;
                });
            // Wisch-Geste/Browser-Zurück animiert der Browser selbst – nur unseren Zurück-Knopf überblenden
            if (animateNextPop) {
                animateNextPop = false;
                withTransition(update);
            } else {
                update();
            }
        };
        window.addEventListener('hashchange', onChange);
        window.addEventListener('popstate', onChange);
        return () => {
            window.removeEventListener('hashchange', onChange);
            window.removeEventListener('popstate', onChange);
        };
    }, []);
    const navigate = (path: string): void => {
        if (path === readRoute().join('/')) {
            return;
        }
        // Eintrag als "in der App navigiert" markieren: Zurück kann dann history.back() nutzen
        history.pushState({ sv: true }, '', `#/${path}`);
        withTransition(() => setRoute(readRoute()));
    };
    return [route, navigate];
}

/**
 * Scroll-Position je Seite merken und beim Wiederkommen herstellen.
 * Raum-Seiten (Unterseiten) öffnen immer oben.
 */
function useScrollMemory(route: string[]): void {
    const key = route.join('/') || 'home';
    const current = useRef(key);
    useEffect(() => {
        const onScroll = (): void => {
            scrollPositions.set(current.current, window.scrollY);
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, []);
    useLayoutEffect(() => {
        if (current.current === key) {
            return;
        }
        current.current = key;
        window.scrollTo(0, route.length > 1 ? 0 : (scrollPositions.get(key) ?? 0));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
}

const TABS = [
    { id: 'home', label: t('Home'), icon: 'home' },
    { id: 'rooms', label: t('Rooms'), icon: 'rooms' },
    { id: 'energy', label: t('Energy'), icon: 'energy', needs: 'energy' },
    { id: 'security', label: t('Security'), icon: 'shield', needs: 'security' },
    { id: 'shutters', label: t('Shading'), icon: 'blind', needs: 'shutters' },
    { id: 'more', label: t('More'), icon: 'more' },
];

export function App(): React.JSX.Element {
    const [route, navigate] = useRoute();
    useScrollMemory(route);
    const { status, model } = useConnection();
    const hasSecurity = !!model?.cameras?.length || !!model?.securityStations?.length;
    const tabs = TABS.filter(
        item =>
            !item.needs ||
            (item.needs === 'energy' &&
                (!!model?.energy.length || !!model?.wallboxes.length || !!model?.pvForecast.length)) ||
            (item.needs === 'shutters' && !!model?.shutterControl.length) ||
            (item.needs === 'security' && hasSecurity),
    );
    const [tab = 'home', param] = route;
    const [detailId, setDetailId] = useState<string | null>(null);
    const [addTile, setAddTile] = useState<TilePlace | null>(null);
    const [editing, setEditing] = useState(false);

    let view: React.JSX.Element;
    if (tab === 'rooms' && param) {
        view = (
            <RoomView
                roomId={decodeURIComponent(param)}
                onBack={() =>
                    // Zurück dorthin, woher man kam (Raumliste oder Startseite); sonst zur Raumliste
                    (history.state as { sv?: boolean } | null)?.sv ? animatedBack() : navigate('rooms')
                }
            />
        );
    } else if (tab === 'rooms') {
        view = <RoomsView onNavigate={navigate} />;
    } else if (tab === 'shutters') {
        view = <ShutterView />;
    } else if (tab === 'security') {
        view = <SecurityView />;
    } else if (tab === 'energy') {
        view = <EnergyView />;
    } else if (tab === 'more') {
        view = <MoreView onNavigate={navigate} />;
    } else {
        view = <HomeView onNavigate={navigate} />;
    }

    return (
        <EditContext.Provider value={{ editing: editing && !!model?.editable, setEditing }}>
            <DetailContext.Provider value={setDetailId}>
                <AddTileContext.Provider value={setAddTile}>
                    {/* Neu aufbauen, wenn sich die Sprache ändert (Texte stehen auch in gespeicherten Zuständen) */}
                    <div
                        className="app"
                        key={getLanguage()}
                    >
                        <nav
                            className="nav"
                            aria-label={t('Main navigation')}
                        >
                            <div className="nav__brand">SmartVis</div>
                            {tabs.map(item => (
                                <a
                                    key={item.id}
                                    href={`#/${item.id}`}
                                    className={`nav__item${tab === item.id ? ' nav__item--active' : ''}${
                                        // Handy: höchstens 5 Einträge – Beschattung ist dann über "Mehr" erreichbar
                                        item.id === 'shutters' && hasSecurity ? ' nav__item--wide' : ''
                                    }`}
                                    aria-current={tab === item.id ? 'page' : undefined}
                                    onClick={e => {
                                        // Über navigate (statt reinem Hash-Link), damit der Wechsel überblendet wird
                                        if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                                            e.preventDefault();
                                            // Erneut auf den aktiven Tab: nach oben (wie bei iOS-Apps)
                                            if (tab === item.id && route.length <= 1) {
                                                window.scrollTo({
                                                    top: 0,
                                                    behavior: motionAllowed() ? 'smooth' : 'auto',
                                                });
                                            } else {
                                                navigate(item.id);
                                            }
                                        }
                                    }}
                                >
                                    <Icon name={item.icon} />
                                    <span>{item.label}</span>
                                </a>
                            ))}
                        </nav>
                        <main className="main">
                            {status !== 'online' && (
                                <div
                                    className={`banner banner--${status}`}
                                    role="status"
                                >
                                    {status === 'connecting' ? t('Connecting …') : t('No connection – trying again …')}
                                </div>
                            )}
                            {/* key: neue Seite = neuer Knoten; ohne View Transitions blendet CSS ihn kurz ein */}
                            <div
                                key={route.join('/') || 'home'}
                                className="page"
                            >
                                {view}
                            </div>
                        </main>
                        <Toast />
                        {detailId?.startsWith('tile:') && editing && model?.editable && (
                            <EditTileSheet
                                tileId={detailId}
                                onClose={() => setDetailId(null)}
                            />
                        )}
                        {detailId?.startsWith('action:') && editing && model?.editable && (
                            <EditActionSheet
                                actionId={detailId}
                                onClose={() => setDetailId(null)}
                            />
                        )}
                        {addTile && editing && model?.editable && (
                            <AddTileSheet
                                place={addTile}
                                onClose={() => setAddTile(null)}
                            />
                        )}
                        {detailId &&
                            !detailId.startsWith('tile:') &&
                            !detailId.startsWith('action:') &&
                            (editing && model?.editable ? (
                                <EditDeviceSheet
                                    deviceId={detailId}
                                    onClose={() => setDetailId(null)}
                                />
                            ) : (
                                <DeviceDetail
                                    deviceId={detailId}
                                    onClose={() => setDetailId(null)}
                                />
                            ))}
                    </div>
                </AddTileContext.Provider>
            </DetailContext.Provider>
        </EditContext.Provider>
    );
}
