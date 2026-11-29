import { expect } from 'chai';
import { minutes, snapshot, watts } from '../../../src-www/src/energy';
import { discover } from '../discovery';

function st(id: string, unit = '', role = 'value'): [string, ioBroker.Object] {
    return [
        id,
        {
            _id: id,
            type: 'state',
            common: { name: id.split('.').pop(), type: 'number', role, unit, read: true, write: false },
            native: {},
        } as unknown as ioBroker.Object,
    ];
}

const I = 'victron-cerbo.0';
const S = `${I}.system.0`;
/** As on a boat: solar chargers, a shore power charger, a battery monitor and a Phoenix inverter */
const objects = Object.fromEntries([
    st(`${S}.Dc.Pv.Power`, 'W', 'value.power'),
    st(`${S}.Dc.System.Power`, 'W', 'value.power'),
    st(`${S}.Dc.Charger.Power`, 'W', 'value.power'),
    st(`${S}.Dc.Battery.Power`, 'W', 'value.power'),
    st(`${S}.Dc.Battery.Soc`, '%'),
    st(`${S}.Dc.Battery.TimeToGo`, 's'),
    st(`${S}.Ac.Consumption.L1.Power`, 'W', 'value.power'),
    st(`${I}.inverter.279.Ac.Out.L1.S`, 'VA'),
    st(`${I}.info.connection`, '', 'indicator.connected'),
]) as Record<string, ioBroker.Object>;

describe('profile: victron-cerbo', () => {
    const result = discover(objects, { language: 'de', ignoreAdapters: [] });
    const system = result.model.energy[0];

    it('detects the DC system of the GX device', () => {
        expect(result.model.energy).to.have.length(1);
        expect(system.id).to.equal(I);
        expect(system.name).to.equal('Victron-System');
        expect(system.flows.pv?.id).to.equal(`${S}.Dc.Pv.Power`);
        expect(system.flows.home?.id).to.equal(`${S}.Dc.System.Power`);
        expect(system.flows.gridImport?.id).to.equal(`${S}.Dc.Charger.Power`);
        expect(system.flows.gridImport?.name).to.equal('Landstrom');
        // The grid node is the shore connection, not the public grid
        expect(system.gridName).to.equal('Landstrom');
        expect(system.flows.gridExport).to.equal(undefined);
        expect(system.battery?.soc?.id).to.equal(`${S}.Dc.Battery.Soc`);
        expect(system.connected?.id).to.equal(`${I}.info.connection`);
        expect(result.stateIds).to.include.members([`${S}.Dc.Battery.Power`, `${S}.Dc.System.Power`]);
    });

    it('splits the signed battery power into charging and discharging', () => {
        const charge = system.flows.batteryCharge;
        const discharge = system.flows.batteryDischarge;
        expect(charge?.id).to.equal(`${S}.Dc.Battery.Power`);
        expect(discharge?.id).to.equal(`${S}.Dc.Battery.Power`);
        expect(charge?.negate).to.equal(undefined);
        expect(discharge?.negate).to.equal(true);
        // Shore power 710 W: 400 W into the battery, 310 W consumption
        const charging = {
            [`${S}.Dc.Battery.Power`]: { val: 400, ack: true, ts: 0 },
            [`${S}.Dc.Charger.Power`]: { val: 710, ack: true, ts: 0 },
            [`${S}.Dc.System.Power`]: { val: 310, ack: true, ts: 0 },
        };
        const flow = snapshot(system, charging);
        expect([flow.batteryCharge, flow.batteryDischarge, flow.gridImport, flow.home]).to.deep.equal([
            400, 0, 710, 310,
        ]);
        // Inverter on: the battery delivers 2015 W
        const inverting = { [`${S}.Dc.Battery.Power`]: { val: -2015, ack: true, ts: 0 } };
        expect(watts(charge, inverting)).to.equal(0);
        expect(watts(discharge, inverting)).to.equal(2015);
    });

    it('shows the remaining time in minutes', () => {
        const remaining = system.battery?.remaining;
        expect(remaining?.unit).to.equal('s');
        expect(minutes(remaining, { [`${S}.Dc.Battery.TimeToGo`]: { val: 5400, ack: true, ts: 0 } })).to.equal(90);
    });

    it('leaves out systems with a VE.Bus Multi', () => {
        const multi = {
            ...objects,
            ...Object.fromEntries([st(`${I}.vebus.276.Ac.ActiveIn.L1.P`, 'W', 'value.power')]),
        } as Record<string, ioBroker.Object>;
        expect(discover(multi, { language: 'de', ignoreAdapters: [] }).model.energy).to.have.length(0);
    });

    it('can be disabled via ignored adapters', () => {
        expect(discover(objects, { language: 'de', ignoreAdapters: ['victron-cerbo'] }).model.energy).to.have.length(0);
    });
});
