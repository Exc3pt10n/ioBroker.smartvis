import { t, tn } from '../../../src/shared/i18n';
import { ROOM_ICON_CHOICES, climateSources, roomDevices, roomIcon } from '../rooms';
import { useState } from 'react';
import type { SvDevice, SvEdit, SvRoom } from '../../../src/shared/protocol';

type DevicePatch = Extract<SvEdit, { kind: 'device' }>['patch'];
import { Sheet } from '../components/Sheet';
import { SwitchRow } from '../components/Switch';
import { connection, useConnection } from '../connection';
import { TYPE_LABELS } from '../device';
import { SizePicker } from '../components/SizePicker';
import { deviceTileSizes } from '../tileSizes';

const NEW_ROOM = '__new__';
const NO_ROOM = '__none__';

/** Namensfeld: speichert beim Verlassen oder mit Enter, leer = zurück zur Erkennung */
function NameField({
    value,
    original,
    onSave,
}: {
    value: string;
    original?: string;
    onSave: (name: string | null) => void;
}): React.JSX.Element {
    const [draft, setDraft] = useState(value);
    const commit = (): void => {
        const name = draft.trim();
        if (!name || name === original) {
            onSave(null);
            setDraft(original || value);
        } else if (name !== value) {
            onSave(name);
        }
    };
    return (
        <div className="field">
            <label
                className="field__label"
                htmlFor="edit-name"
            >
                {t('Name')}
            </label>
            <input
                id="edit-name"
                className="field__input"
                value={draft}
                maxLength={60}
                autoComplete="off"
                enterKeyHint="done"
                onChange={e => setDraft(e.target.value)}
                onBlur={commit}
                onKeyDown={e => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            {original && (
                <button
                    type="button"
                    className="field__reset"
                    onClick={() => {
                        setDraft(original);
                        onSave(null);
                    }}
                >
                    {t('Reset to “{name}”', { name: original })}
                </button>
            )}
        </div>
    );
}

export function EditDeviceSheet({
    deviceId,
    onClose,
}: {
    deviceId: string;
    onClose: () => void;
}): React.JSX.Element | null {
    const { model } = useConnection();
    const [newRoom, setNewRoom] = useState<string | null>(null);
    const device: SvDevice | undefined = model?.devices.find(d => d.id === deviceId);
    if (!model || !device) {
        return null;
    }
    const patch = (p: DevicePatch): void => connection.edit({ kind: 'device', id: device.id, patch: p });
    const detectedRoom = device.originalRoomId !== undefined ? device.originalRoomId : device.roomId;
    const roomName = (id: string | null | undefined): string =>
        id ? (model.rooms.find(r => r.id === id)?.name ?? id) : t('Without room');
    const customized =
        device.originalName || device.originalRoomId !== undefined || device.hidden || device.favorite || device.size;
    const sizes = deviceTileSizes(device);

    return (
        <Sheet
            title={device.name}
            subtitle={`${TYPE_LABELS[device.type] || device.type} · ${device.adapter}`}
            onClose={onClose}
        >
            <div className="detail__controls">
                <NameField
                    key={device.name}
                    value={device.name}
                    original={device.originalName}
                    onSave={name => patch({ name })}
                />
                <div className="field">
                    <label
                        className="field__label"
                        htmlFor="edit-room"
                    >
                        {t('Room')}
                    </label>
                    <select
                        id="edit-room"
                        className="field__input"
                        value={newRoom !== null ? NEW_ROOM : (device.roomId ?? NO_ROOM)}
                        onChange={e => {
                            const v = e.target.value;
                            if (v === NEW_ROOM) {
                                setNewRoom('');
                                return;
                            }
                            setNewRoom(null);
                            const roomId = v === NO_ROOM ? null : v;
                            // Zurück in den erkannten Raum = Override entfernen
                            patch({ roomId: roomId === detectedRoom ? '' : roomId });
                        }}
                    >
                        {/* Zonen sind keine Räume: Geräte lassen sich nur Räumen zuordnen */}
                        {model.rooms
                            .filter(r => r.kind !== 'zone')
                            .map(r => (
                                <option
                                    key={r.id}
                                    value={r.id}
                                >
                                    {r.name}
                                    {r.hidden ? ` (${t('hidden')})` : ''}
                                </option>
                            ))}
                        <option value={NO_ROOM}>{t('Without room')}</option>
                        <option value={NEW_ROOM}>＋ {t('New room …')}</option>
                    </select>
                    {device.originalRoomId !== undefined && (
                        <span className="field__hint">Erkannt: {roomName(device.originalRoomId)}</span>
                    )}
                </div>
                {newRoom !== null && (
                    <form
                        className="field field--inline"
                        onSubmit={e => {
                            e.preventDefault();
                            if (newRoom.trim()) {
                                connection.edit({ kind: 'createRoom', name: newRoom, deviceId: device.id });
                                setNewRoom(null);
                            }
                        }}
                    >
                        <input
                            className="field__input"
                            placeholder={t('Name of the new room')}
                            aria-label={t('Name of the new room')}
                            value={newRoom}
                            maxLength={60}
                            autoFocus
                            onChange={e => setNewRoom(e.target.value)}
                        />
                        <button
                            type="submit"
                            className="action action--primary"
                        >
                            {t('Create')}
                        </button>
                    </form>
                )}
                <SwitchRow
                    label={t('Favorite')}
                    hint={t('Show on the home page')}
                    checked={!!device.favorite}
                    onChange={v => patch({ favorite: v })}
                />
                {sizes.length > 1 && (
                    <div className="field">
                        <span className="field__label">{t('Tile size')}</span>
                        <SizePicker
                            value={device.size && sizes.includes(device.size) ? device.size : '1x1'}
                            sizes={sizes}
                            onChange={size => patch({ size })}
                        />
                        <span className="field__hint">{t('A wide tile can be operated directly.')}</span>
                    </div>
                )}
                <SwitchRow
                    label={t('Hide')}
                    hint={t('Only visible in edit mode')}
                    checked={!!device.hidden}
                    onChange={v => patch({ hidden: v })}
                />
            </div>
            {customized && (
                <button
                    type="button"
                    className="action action--danger"
                    onClick={() => connection.edit({ kind: 'resetDevice', id: device.id })}
                >
                    {t('Reset all customizations')}
                </button>
            )}
        </Sheet>
    );
}

export function EditRoomSheet({ room, onClose }: { room: SvRoom; onClose: () => void }): React.JSX.Element {
    const { model } = useConnection();
    const current = model?.rooms.find(r => r.id === room.id) || room;
    const zone = current.kind === 'zone';
    const count = model ? roomDevices(current, model.devices).length : 0;
    const source = {
        enum: t('Room from ioBroker'),
        adapter: t('Room from Hue'),
        name: t('Room from device names'),
        custom: t('Room created by you'),
    }[current.source];
    // Wählbare Quellen für Raumtemperatur, Luftfeuchtigkeit und CO₂ (nur Geräte dieses Raums)
    const sources =
        zone || !model
            ? { temperature: [], humidity: [], co2: [] }
            : climateSources(roomDevices(current, model.devices));

    return (
        <Sheet
            title={current.name}
            subtitle={`${zone ? t('Zone from Hue') : source} · ${tn(count, '{n} device', '{n} devices')}`}
            onClose={onClose}
        >
            <div className="detail__controls">
                <NameField
                    key={current.name}
                    value={current.name}
                    original={current.originalName}
                    onSave={name => connection.edit({ kind: 'room', id: current.id, patch: { name } })}
                />
                <SwitchRow
                    label={t('Hide')}
                    hint={zone ? t('Hide the zone in the room list') : t('Hide the room in the room list')}
                    checked={!!current.hidden}
                    onChange={v => connection.edit({ kind: 'room', id: current.id, patch: { hidden: v } })}
                />
            </div>
            <div className="detail__controls icon-picker">
                <span className="setting__text">{t('Icon')}</span>
                <div
                    className="icon-picker__grid"
                    role="radiogroup"
                    aria-label={t('Icon of the room')}
                >
                    <button
                        type="button"
                        role="radio"
                        aria-checked={!current.icon}
                        className={`icon-picker__auto${!current.icon ? ' is-selected' : ''}`}
                        onClick={() => connection.edit({ kind: 'room', id: current.id, patch: { icon: null } })}
                    >
                        {roomIcon({ ...current, icon: undefined })} {t('Automatic')}
                    </button>
                    {ROOM_ICON_CHOICES.map(icon => (
                        <button
                            key={icon}
                            type="button"
                            role="radio"
                            aria-checked={current.icon === icon}
                            aria-label={`${t('Icon')} ${icon}`}
                            className={current.icon === icon ? 'is-selected' : ''}
                            onClick={() => connection.edit({ kind: 'room', id: current.id, patch: { icon } })}
                        >
                            {icon}
                        </button>
                    ))}
                </div>
            </div>
            {(sources.temperature.length > 0 || sources.humidity.length > 0 || sources.co2.length > 0) && (
                <div className="detail__controls">
                    {(['temperature', 'humidity', 'co2'] as const).map(kind => {
                        const options = sources[kind];
                        if (!options.length) {
                            return null;
                        }
                        const chosen =
                            (kind === 'temperature'
                                ? current.temperatureState
                                : kind === 'humidity'
                                  ? current.humidityState
                                  : current.co2State) || '';
                        const label =
                            kind === 'temperature'
                                ? t('Temperature source')
                                : kind === 'humidity'
                                  ? t('Humidity source')
                                  : t('CO₂ source');
                        return (
                            <div
                                key={kind}
                                className="setting setting--select"
                            >
                                <label
                                    className="setting__text"
                                    htmlFor={`room-${kind}`}
                                >
                                    {label}
                                </label>
                                <select
                                    id={`room-${kind}`}
                                    className="field__input"
                                    value={chosen}
                                    onChange={e => {
                                        const value = e.target.value || null;
                                        connection.edit({
                                            kind: 'room',
                                            id: current.id,
                                            patch:
                                                kind === 'temperature'
                                                    ? { temperatureState: value }
                                                    : kind === 'humidity'
                                                      ? { humidityState: value }
                                                      : { co2State: value },
                                        });
                                    }}
                                >
                                    <option value="">{t('Automatic')}</option>
                                    {options.map(o => (
                                        <option
                                            key={o.id}
                                            value={o.id}
                                        >
                                            {o.label}
                                        </option>
                                    ))}
                                    {chosen && !options.some(o => o.id === chosen) && (
                                        <option value={chosen}>{t('Chosen source')}</option>
                                    )}
                                </select>
                            </div>
                        );
                    })}
                </div>
            )}
            {current.source === 'custom' && (
                <button
                    type="button"
                    className="action action--danger"
                    onClick={() => {
                        connection.edit({ kind: 'deleteRoom', id: current.id });
                        onClose();
                    }}
                >
                    {t('Delete room')}
                    {count
                        ? ` (${tn(count, '{n} device returns to its detected room', '{n} devices return to their detected room')})`
                        : ''}
                </button>
            )}
        </Sheet>
    );
}

export function CreateRoomSheet({ onClose }: { onClose: () => void }): React.JSX.Element {
    const [name, setName] = useState('');
    return (
        <Sheet
            title={t('New room')}
            onClose={onClose}
        >
            <form
                className="detail__controls"
                onSubmit={e => {
                    e.preventDefault();
                    if (name.trim()) {
                        connection.edit({ kind: 'createRoom', name });
                        onClose();
                    }
                }}
            >
                <div className="field">
                    <label
                        className="field__label"
                        htmlFor="new-room"
                    >
                        {t('Name')}
                    </label>
                    <input
                        id="new-room"
                        className="field__input"
                        value={name}
                        maxLength={60}
                        autoFocus
                        onChange={e => setName(e.target.value)}
                    />
                </div>
                <button
                    type="submit"
                    className="action action--primary"
                    disabled={!name.trim()}
                >
                    {t('Create')}
                </button>
            </form>
        </Sheet>
    );
}
