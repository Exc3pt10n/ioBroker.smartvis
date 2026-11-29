/**
 * Zustand einer Adapter-Instanz auf der ioBroker-Karte (Mehr → ioBroker), gemeinsam für die Web-App und die nativen
 * Apps (Testfälle in src/lib/system.test.ts).
 */
import type { SvInstanceStatus, SvStateRef, SvStateValue } from './protocol';

type States = Record<string, SvStateValue | null | undefined>;

export type InstanceState = 'running' | 'stopped' | 'disconnected' | 'disabled' | 'scheduled';

function bool(ref: SvStateRef | undefined, states: States): boolean | undefined {
    const v = ref ? states[ref.id]?.val : undefined;
    return typeof v === 'boolean' ? v : undefined;
}

/**
 * Läuft die Instanz gerade als Web-Erweiterung in ihrer web-Instanz (ohne eigenen Prozess)?
 *
 * - `info.extension` vorhanden (z. B. rest-api): dieser State entscheidet.
 * - sonst zählt der eigene Prozess, solange er läuft (`alive`): frigate etwa behält mit der Web-Erweiterung seinen
 *   Prozess (MQTT). Erst ohne eigenen Prozess gilt sie als Teil von web – mcp und simple-api beenden ihn selbst,
 *   wenn `native.webInstance` gesetzt ist.
 */
export function runsInWeb(i: SvInstanceStatus, states: States): boolean {
    if (!i.webAlive) {
        return false;
    }
    return i.extension ? bool(i.extension, states) === true : bool(i.alive, states) !== true;
}

/**
 * Zustand einer Instanz: Dienste (daemon) müssen laufen; geplante/einmalige Adapter laufen nur zeitweise und gelten
 * deshalb nicht als gestört. Eine Web-Erweiterung hat den Zustand ihrer web-Instanz; ihr `info.connection` gilt
 * dann nicht (sie setzt es nur für ihren eigenen Server, beim Wechsel in web auf false).
 */
export function instanceState(i: SvInstanceStatus, states: States): InstanceState {
    if (!i.enabled) {
        return 'disabled';
    }
    const inWeb = runsInWeb(i, states);
    const alive = bool(inWeb ? i.webAlive : i.alive, states);
    if (i.mode && i.mode !== 'daemon') {
        return alive ? 'running' : 'scheduled';
    }
    if (alive !== true) {
        return 'stopped';
    }
    const connected = bool(inWeb ? i.webConnected : i.connected, states);
    if (connected === false || (!inWeb && bool(i.connection, states) === false)) {
        return 'disconnected';
    }
    return 'running';
}
