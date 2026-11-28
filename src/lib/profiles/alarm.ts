import { t } from '../../shared/i18n';
import type { SvSecurityStation } from '../../shared/protocol';
import { ref, type AdapterProfile } from './types';

/**
 * Values of `use.list` of the alarm adapter: the commands, which the adapter also confirms (ack) with the mode
 * reached. "Sharp inside" arms only the circuits meant for being at home (doors, windows), so it is "At home".
 * "Enable with delay" stays in the state until the countdown ends and the adapter sets 1.
 */
const MODES: Record<string, string> = {
    0: 'Disarmed',
    1: 'Away',
    2: 'At home',
    3: 'Arm with delay',
    4: 'Night rest',
};

/**
 * Alarm system of the adapter alarm: one station per instance. The mode is set and read through `use.list`,
 * a burglary is `status.burglar_alarm`. The instance is claimed: its buttons, circuit lists and zone switches
 * are no devices.
 */
export const alarmProfile: AdapterProfile = {
    adapter: 'alarm',
    claimsInstance: true,
    detect(instance, objects) {
        const list = ref(objects, `${instance}.use.list`, 'Security mode');
        if (!list) {
            return null;
        }
        const own = (objects[list.id]?.common as ioBroker.StateCommon | undefined)?.states;
        const keys = own && typeof own === 'object' && !Array.isArray(own) ? Object.keys(own) : Object.keys(MODES);
        const index = Number(instance.split('.').pop());
        const station: SvSecurityStation = {
            id: instance,
            name: index ? `${t('Alarm system')} ${index + 1}` : t('Alarm system'),
            adapter: 'alarm',
            guardMode: {
                ...list,
                states: Object.fromEntries(keys.filter(k => MODES[k]).map(k => [k, t(MODES[k])])),
            },
            alarm: ref(objects, `${instance}.status.burglar_alarm`, 'Burglary'),
        };
        return { securityStations: [station] };
    },
};
