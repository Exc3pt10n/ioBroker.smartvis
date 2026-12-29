import { t } from '../../../src/shared/i18n';
import type { SvAction } from '../../../src/shared/protocol';
import { connection } from '../connection';
import { useOpenDetail } from '../detail';
import { moved, useEditing } from '../editing';
import { MoveButtons } from './EditButton';
import { DragHandle, useSortable } from './SortableGrid';

/**
 * Aktions-Kachel: schreibt beim Antippen einen festen Wert in den gewählten Datenpunkt.
 * Bewusst kein Schalter – jeder Tipp löst den Befehl erneut aus (z. B. Skript, Taster, Wake-on-LAN).
 * Im Bearbeiten-Modus öffnet ein Tipp die Einstellungen.
 */
export function ActionTile({
    action,
    reorder,
}: {
    action: SvAction;
    /** Reihenfolge, in der die Kachel im Bearbeiten-Modus verschoben werden kann */
    reorder?: { ids: string[]; kind: 'favoriteOrder' | 'tileOrder' };
}): React.JSX.Element {
    const { editing } = useEditing();
    const openDetail = useOpenDetail();
    const sort = useSortable();
    const run = (): void => {
        if (editing) {
            openDetail(action.id);
            return;
        }
        if (action.confirm && !window.confirm(t('Run “{name}”?', { name: action.name }))) {
            return;
        }
        connection.setState(action.state, action.value, action.ack);
    };
    return (
        <div
            className={`tile-wrap${action.hidden ? ' is-hidden' : ''}${editing ? ' is-editing' : ''}${sort?.dragId === action.id ? ' is-dragging' : ''}`}
            data-sort-id={reorder ? action.id : undefined}
        >
            <button
                type="button"
                className="tile"
                title={action.state}
                onClick={run}
            >
                <span className="tile__icon">
                    <span aria-hidden="true">{action.icon || '⚡'}</span>
                </span>
                <span className="tile__name">
                    {action.name}
                    {editing && action.hidden && <span className="badge">{t('hidden')}</span>}
                </span>
                <span className="tile__value">▶</span>
            </button>
            {editing && reorder && (
                <DragHandle
                    id={action.id}
                    label={action.name}
                />
            )}
            {editing && reorder && (
                <MoveButtons
                    label={action.name}
                    canBack={reorder.ids.indexOf(action.id) > 0}
                    canForward={reorder.ids.indexOf(action.id) < reorder.ids.length - 1}
                    onMove={delta => {
                        const ids = moved(reorder.ids, action.id, delta);
                        if (ids) {
                            connection.edit({ kind: reorder.kind, ids });
                        }
                    }}
                />
            )}
        </div>
    );
}
