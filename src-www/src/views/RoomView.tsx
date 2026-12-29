import { locale, t } from '../../../src/shared/i18n';
import { DeviceTile } from '../components/DeviceTile';
import { SortableGrid } from '../components/SortableGrid';
import { CustomSections, type SectionDef } from '../components/CustomSections';
import { ScenePanel } from '../components/ScenePanel';
import { CameraGrid } from '../components/Cameras';
import { EditBanner, EditButton } from '../components/EditButton';
import { Icon } from '../components/Icon';
import { useConnection } from '../connection';
import { groupByType, isActive, isCoveredGroup } from '../device';
import { switchLights } from '../lightActions';
import { isLight, roomDevices, roomStatus } from '../rooms';
import { isAction, useEditing, visibleDevices } from '../editing';
import { scenesForRoom } from '../scenes';
import { useAddTile } from '../detail';
import { deviceTileSize } from '../tileSizes';
import { WebComponentTile } from '../components/WebComponentTile';
import { ActionTile } from '../components/ActionTile';
import { AddTileButton } from './TileSheets';

export function RoomView({ roomId, onBack }: { roomId: string; onBack: () => void }): React.JSX.Element {
    const { model, states } = useConnection();
    const { editing } = useEditing();
    const addTile = useAddTile();
    if (!model) {
        return <p className="empty">{t('Loading …')}</p>;
    }
    const isNone = roomId === '_none';
    const room = model.rooms.find(r => r.id === roomId);
    const visible = visibleDevices(model, editing);
    // Hue-Zone: eigener Zonen-Schalter plus ihre Lampen aus den anderen Räumen
    const devices = isNone ? visible.filter(d => !d.roomId) : room ? roomDevices(room, visible) : [];
    const groups = groupByType(devices);
    const status = roomStatus(devices, states, new Set(visible.filter(d => !d.hidden).map(d => d.id)), room);
    // Lampen für "Alle aus/an" – Gruppen ("Alle Lichter") nicht zusätzlich, wenn ihre Lampen sichtbar sind
    const shownIds = new Set(devices.filter(d => !d.hidden).map(d => d.id));
    const lamps = devices.filter(d => !d.hidden && isLight(d) && !isCoveredGroup(d, shownIds));
    const anyOn = lamps.some(d => isActive(d, states));
    const roomLabel = isNone ? t('Without room') : room?.name || t('Unknown room');
    // Szenen: Lampen des Raums unabhängig von ausgeblendeten Kacheln
    const sceneGroups = isNone ? [] : room ? scenesForRoom(model, roomDevices(room, model.devices)) : [];
    // Zone: aus welchen Räumen ihre Lampen stammen
    const zoneRooms =
        room?.kind === 'zone'
            ? [
                  ...new Set(
                      devices
                          .filter(d => d.roomId !== room.id)
                          .map(d => model.rooms.find(r => r.id === d.roomId)?.name)
                          .filter((n): n is string => !!n),
                  ),
              ]
            : [];

    const cameras = isNone ? [] : (model.cameras || []).filter(c => c.roomId === roomId);
    // Kacheln dieses Raums: Web-Components und Aktions-Buttons (ausgeblendete nur im Bearbeiten-Modus)
    const tiles = isNone
        ? []
        : [
              ...(model.tiles || []).filter(t => t.roomId === roomId && (editing || !t.hidden)),
              ...(model.actions || []).filter(a => a.roomId === roomId && (editing || !a.hidden)),
          ];

    // Bereiche: je Gerätegruppe eine Karte, Szenen direkt nach dem Licht (Anordnung gilt für alle Räume)
    const deviceSections: SectionDef[] = groups.flatMap(({ group, devices: list }): SectionDef[] => [
        {
            key: group.key,
            label: group.label,
            node: (
                <section
                    className="group"
                    aria-labelledby={`group-${group.key}`}
                >
                    <div className="group__head">
                        <h2
                            id={`group-${group.key}`}
                            className="subtitle"
                        >
                            <span aria-hidden="true">{group.icon}</span> {group.label}
                            <span className="group__count">{list.length}</span>
                        </h2>
                        {group.key === 'light' && !editing && lamps.length > 1 && (
                            <button
                                type="button"
                                className="pillbtn"
                                aria-label={`${roomLabel}: ${anyOn ? t('switch all lights off') : t('switch all lights on')}`}
                                onClick={() => switchLights(lamps, !anyOn, states, roomLabel)}
                            >
                                <Icon
                                    name="light"
                                    size={14}
                                />{' '}
                                {anyOn ? t('All off') : t('All on')}
                            </button>
                        )}
                    </div>
                    {/* Sortieren innerhalb der Gruppe */}
                    <SortableGrid
                        items={list}
                        getId={d => d.id}
                        kind="deviceOrder"
                        tileSize={deviceTileSize}
                        render={(d, order) => (
                            <DeviceTile
                                key={d.id}
                                device={d}
                                reorder={{ ids: order, kind: 'deviceOrder' }}
                            />
                        )}
                    />
                </section>
            ),
        },
        ...(group.key === 'light' || (!groups.some(g => g.group.key === 'light') && group === groups[0].group)
            ? [
                  {
                      key: 'scenes',
                      label: t('Scenes'),
                      node:
                          sceneGroups.length > 0 ? (
                              <ScenePanel
                                  groups={sceneGroups}
                                  collapsible
                              />
                          ) : null,
                  },
              ]
            : []),
    ]);
    const sections: SectionDef[] = [
        ...deviceSections,
        {
            key: 'cameras',
            label: t('Cameras'),
            node: cameras.length ? (
                <section
                    className="group"
                    aria-labelledby="group-cameras"
                >
                    <div className="group__head">
                        <h2
                            id="group-cameras"
                            className="subtitle"
                        >
                            <span aria-hidden="true">📷</span> {t('Cameras')}
                            <span className="group__count">{cameras.length}</span>
                        </h2>
                    </div>
                    <CameraGrid cameras={cameras} />
                </section>
            ) : null,
        },
        {
            key: 'tiles',
            label: t('Tiles'),
            node:
                tiles.length || (editing && !isNone) ? (
                    <section
                        className="group"
                        aria-labelledby="group-tiles"
                    >
                        <div className="group__head">
                            <h2
                                id="group-tiles"
                                className="subtitle"
                            >
                                <span aria-hidden="true">🧩</span> {t('Tiles')}
                                <span className="group__count">{tiles.length}</span>
                            </h2>
                        </div>
                        <SortableGrid
                            items={tiles}
                            getId={tile => tile.id}
                            kind="tileOrder"
                            tileSize={tile => (isAction(tile) ? '1x1' : tile.size)}
                            render={(tile, order) =>
                                isAction(tile) ? (
                                    <ActionTile
                                        key={tile.id}
                                        action={tile}
                                        reorder={{ ids: order, kind: 'tileOrder' }}
                                    />
                                ) : (
                                    <WebComponentTile
                                        key={tile.id}
                                        tile={tile}
                                        reorder={{ ids: order, kind: 'tileOrder' }}
                                    />
                                )
                            }
                            after={editing ? <AddTileButton onClick={() => addTile({ roomId })} /> : undefined}
                        />
                    </section>
                ) : null,
        },
    ];

    return (
        <>
            <div className="titlebar">
                <button
                    type="button"
                    className="iconbtn"
                    onClick={onBack}
                    aria-label={t('Back')}
                >
                    <Icon name="back" />
                </button>
                <div className="titlebar__text">
                    <h1 className="title">{roomLabel}</h1>
                    {(zoneRooms.length > 0 ||
                        status.temperature !== undefined ||
                        status.humidity !== undefined ||
                        status.co2 !== undefined) && (
                        <p className="titlebar__status">
                            {zoneRooms.length > 0 && (
                                <span>
                                    🔆 {t('Zone')} · {zoneRooms.join(', ')}
                                </span>
                            )}
                            {status.temperature !== undefined && (
                                <span>
                                    🌡️ {status.temperature.toLocaleString(locale(), { maximumFractionDigits: 1 })}°
                                </span>
                            )}
                            {status.humidity !== undefined && <span>💧 {Math.round(status.humidity)} %</span>}
                            {status.co2 !== undefined && <span>CO₂ {Math.round(status.co2)} ppm</span>}
                        </p>
                    )}
                </div>
                <span className="titlebar__spacer" />
                <EditButton />
            </div>
            <EditBanner
                text={t(
                    'Tap a tile to rename, move or hide it · drag tiles and sections by the handle ⠿ · the order of sections applies to all rooms',
                )}
            />
            {devices.length === 0 && cameras.length === 0 && tiles.length === 0 && !editing ? (
                <p className="empty">{t('No devices in this room.')}</p>
            ) : (
                <CustomSections
                    view="room"
                    sections={sections}
                />
            )}
        </>
    );
}
