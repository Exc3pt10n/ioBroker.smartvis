import { expect } from 'chai';
import { discover } from '../discovery';

function st(
    id: string,
    type: string,
    role: string,
    write = false,
    states?: Record<string, string>,
): [string, ioBroker.Object] {
    return [
        id,
        {
            _id: id,
            type: 'state',
            common: { name: id.split('.').pop(), type, role, read: true, write, ...(states && { states }) },
            native: {},
        } as unknown as ioBroker.Object,
    ];
}

const I = 'alarm.0';
/** The states of the alarm adapter (a part of them) */
const objects = Object.fromEntries([
    st(`${I}.use.list`, 'number', 'level', true, {
        0: 'disable',
        1: 'enable',
        2: 'sharp inside',
        3: 'enable with delay',
        4: 'night rest',
    }),
    st(`${I}.use.enable`, 'boolean', 'button', true),
    st(`${I}.use.disable`, 'boolean', 'button', true),
    st(`${I}.use.panic`, 'boolean', 'button', true),
    st(`${I}.status.state_list`, 'number', 'value'),
    st(`${I}.status.burglar_alarm`, 'boolean', 'indicator'),
    st(`${I}.status.siren`, 'boolean', 'indicator'),
    st(`${I}.presence.on_off`, 'boolean', 'switch', true),
    st(`${I}.zone.one_on_off`, 'boolean', 'switch', true),
]) as Record<string, ioBroker.Object>;

describe('profile: alarm', () => {
    const result = discover(objects, { language: 'de', ignoreAdapters: [] });
    const stations = result.model.securityStations ?? [];

    it('detects the alarm system as a station and no devices', () => {
        expect(stations).to.have.length(1);
        expect(stations[0].name).to.equal('Alarmanlage');
        expect(stations[0].alarm?.id).to.equal(`${I}.status.burglar_alarm`);
        expect(result.model.devices).to.have.length(0);
    });

    it('sets the mode through use.list with the labels of the security page', () => {
        const mode = stations[0].guardMode!;
        expect(mode.id).to.equal(`${I}.use.list`);
        expect(mode.write).to.equal(true);
        // The security page finds its modes by these labels (At home, Away, Disarmed)
        expect(mode.states).to.deep.equal({
            0: 'Deaktiviert',
            1: 'Abwesend',
            2: 'Zuhause',
            3: 'Verzögert scharf',
            4: 'Nachtruhe',
        });
        expect(result.writableIds.has(mode.id)).to.equal(true);
        expect(result.writableIds.has(`${I}.use.panic`)).to.equal(false);
    });
});
