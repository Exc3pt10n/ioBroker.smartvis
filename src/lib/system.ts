import { t } from '../shared/i18n';
import type { SvHostStatus, SvInstanceStatus, SvSystemStatus } from '../shared/protocol';
import { getName } from './names';
import { ref, type ObjectMap } from './profiles/types';

/**
 * Web-Instanz, in der eine Instanz als Web-Erweiterung laufen kann (`common.webExtension` und `native.webInstance`,
 * wie Admin). "*" = alle web-Instanzen, dann die erste aktivierte. undefined: keine Web-Erweiterung; null: die
 * eingestellte web-Instanz gibt es nicht. Ob sie gerade dort läuft, entscheidet die App nach den Werten
 * (`runsInWeb()`): manche Adapter beenden dafür ihren Prozess (mcp, simple-api), andere behalten ihn (frigate).
 */
function webHost(obj: ioBroker.Object, objects: ObjectMap): string | null | undefined {
    const common = obj.common as { webExtension?: string; mode?: string };
    const webInstance = (obj.native as { webInstance?: unknown } | undefined)?.webInstance;
    if (!common.webExtension || !webInstance || typeof webInstance !== 'string' || common.mode !== 'daemon') {
        return undefined;
    }
    if (webInstance !== '*') {
        return objects[`system.adapter.${webInstance}`]?.type === 'instance' ? webInstance : null;
    }
    const webs = Object.keys(objects)
        .map(id => /^system\.adapter\.(web\.\d+)$/.exec(id)?.[1])
        .filter((id): id is string => !!id && objects[`system.adapter.${id}`]?.type === 'instance')
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return (
        webs.find(id => (objects[`system.adapter.${id}`].common as { enabled?: boolean }).enabled) ?? webs[0] ?? null
    );
}

/**
 * Zustand von ioBroker aus den System-Objekten: Hosts (system.host.<name>.*) und
 * Adapter-Instanzen (system.adapter.<adapter>.<n> mit alive/connected und <adapter>.<n>.info.connection).
 * Eine mögliche Web-Erweiterung bekommt zusätzlich alive/connected ihrer web-Instanz und `info.extension`.
 * Arbeitet bewusst auf allen Objekten – "system" steht standardmäßig auf der Ignorierliste der Erkennung.
 */
export function systemStatus(objects: ObjectMap, lang: string): SvSystemStatus {
    const hosts: SvHostStatus[] = [];
    const instances: SvInstanceStatus[] = [];
    for (const [id, obj] of Object.entries(objects)) {
        if (obj?.type === 'host' && /^system\.host\.[^.]+$/.test(id)) {
            const common = obj.common as { name?: string; hostname?: string; installedVersion?: string };
            const s = (key: string, label: string): ReturnType<typeof ref> => ref(objects, `${id}.${key}`, label);
            hosts.push({
                id,
                name: common.hostname || common.name || id.split('.').pop()!,
                controllerVersion: common.installedVersion,
                alive: s('alive', 'Running'),
                cpu: s('cpu', 'Processor'),
                mem: s('mem', 'Memory'),
                memAvailable: s('memAvailable', 'Free memory'),
                load: s('load', 'Load'),
                uptime: s('uptime', 'Uptime'),
                diskFree: s('diskFree', 'Free disk'),
                diskSize: s('diskSize', 'Disk'),
                diskWarning: s('diskWarning', 'Disk warning threshold'),
                nodeVersion: s('versions.nodeCurrent', 'Node.js') || s('nodeVersion', 'Node.js'),
                nodeNewest: s('versions.nodeNewest', 'Node.js current'),
            });
            continue;
        }
        const m = /^system\.adapter\.([^.]+)\.(\d+)$/.exec(id);
        if (m && obj?.type === 'instance') {
            const common = obj.common as ioBroker.InstanceCommon & { titleLang?: Record<string, string> };
            const instance = `${m[1]}.${m[2]}`;
            const web = webHost(obj, objects);
            const webId = web ? `system.adapter.${web}` : undefined;
            instances.push({
                id: instance,
                adapter: m[1],
                title: common.titleLang?.[lang] || common.titleLang?.en || common.title || getName(obj, lang) || m[1],
                version: common.version,
                mode: common.mode,
                enabled: common.enabled === true,
                host: common.host,
                webInstance: web ?? undefined,
                alive: ref(objects, `${id}.alive`, t('Running')),
                connected: ref(objects, `${id}.connected`, t('Connected to host')),
                connection: ref(objects, `${instance}.info.connection`, t('Connected')),
                ...(webId && {
                    extension: ref(objects, `${instance}.info.extension`, t('Web extension')),
                    webAlive: ref(objects, `${webId}.alive`, t('Running')),
                    webConnected: ref(objects, `${webId}.connected`, t('Connected to host')),
                }),
            });
        }
    }
    hosts.sort((a, b) => a.name.localeCompare(b.name));
    instances.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    return { hosts, instances };
}

/** Alle State-Referenzen der Statuskarte (nur lesend abonnieren) */
export function systemStateIds(status: SvSystemStatus): string[] {
    const ids: string[] = [];
    for (const item of [...status.hosts, ...status.instances]) {
        for (const v of Object.values(item)) {
            if (v && typeof v === 'object' && 'id' in v && typeof (v as { id: unknown }).id === 'string') {
                ids.push((v as { id: string }).id);
            }
        }
    }
    return ids;
}
