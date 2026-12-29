import { expect } from 'chai';
import { discover } from '../discovery';
import { manualEnergySystem } from './manualEnergy';

type Obj = ioBroker.Object;
const st = (id: string, role: string, type: ioBroker.CommonType, unit: string): [string, Obj] => [
    id,
    {
        _id: id,
        type: 'state',
        common: { name: id.split('.').pop()!, role, type, unit, read: true, write: false },
        native: {},
    } as unknown as Obj,
];
const folder = (id: string, type: 'device' | 'channel', name: string): [string, Obj] => [
    id,
    { _id: id, type, common: { name }, native: {} },
];

const objects = Object.fromEntries([
    folder('opendtu.0.total', 'channel', 'Wechselrichter'),
    st('opendtu.0.total.power', 'value.power', 'number', 'W'),
    st('opendtu.0.total.yieldday', 'value.energy', 'number', 'Wh'),
    st('netz.0.total.import', 'value.energy.consumed', 'number', 'kWh'),
    folder('zendure.0.battery', 'channel', 'Speicher'),
    st('zendure.0.battery.outputPackPower', 'value.power', 'number', 'W'),
    st('zendure.0.battery.electricLevel', 'value.battery', 'number', '%'),
    folder('netz.0', 'channel', 'Netzzähler'),
    st('netz.0.import', 'value.power.consumption', 'number', 'W'),
]);

const settings = {
    name: 'Mein Zuhause',
    pv: 'opendtu.0.total.power',
    gridImport: 'netz.0.import',
    batteryDischarge: 'zendure.0.battery.outputPackPower',
    soc: 'zendure.0.battery.electricLevel',
};

describe('manuelle Energiequellen', () => {
    it('baut aus den State-IDs ein Energiesystem', () => {
        const energy = manualEnergySystem(objects, settings);
        expect(energy?.id).to.equal('manual.energy');
        expect(energy?.name).to.equal('Mein Zuhause');
        expect(energy?.flows.pv?.id).to.equal('opendtu.0.total.power');
        expect(energy?.flows.gridImport?.id).to.equal('netz.0.import');
        expect(energy?.flows.batteryDischarge?.id).to.equal('zendure.0.battery.outputPackPower');
        expect(energy?.battery?.soc?.id).to.equal('zendure.0.battery.electricLevel');
        expect(energy?.flows.gridExport).to.equal(undefined);
    });

    it('ignoriert leere Felder und nicht vorhandene States', () => {
        expect(manualEnergySystem(objects, { pv: ' ', gridImport: 'fehlt.0.power' })).to.equal(null);
        const partial = manualEnergySystem(objects, { pv: 'opendtu.0.total.power', home: 'fehlt.0' });
        expect(Object.values(partial!.flows).filter(Boolean)).to.have.length(1);
        expect(manualEnergySystem(objects, undefined)).to.equal(null);
        // Ohne eigenen Namen heißt es wie in der Oberfläche benannt (Deutsch ist die Standardsprache der Tests)
        expect(manualEnergySystem(objects, { pv: 'opendtu.0.total.power' })?.name).to.equal('Manuelles Energiesystem');
    });

    it('baut Zählerstände als Zeiträume (heute und gesamt) mit ihren Einheiten', () => {
        const energy = manualEnergySystem(objects, {
            ...settings,
            dayPv: 'opendtu.0.total.yieldday',
            totalGridImport: 'netz.0.total.import',
        });
        expect(energy?.today?.pv?.id).to.equal('opendtu.0.total.yieldday');
        // Einheit bleibt Wh – die Umrechnung in kWh macht die Anzeige (kwh())
        expect(energy?.today?.pv?.unit).to.equal('Wh');
        expect(energy?.periods?.map(p => p.key)).to.deep.equal(['day', 'total']);
        expect(energy?.periods?.[1].totals.gridImport?.id).to.equal('netz.0.total.import');
        // Nicht gesetzte Zähler eines Zeitraums bleiben leer
        expect(energy?.periods?.[0].totals.gridImport).to.equal(undefined);
        // Nur Zähler (ohne Leistungen) ergibt trotzdem ein System; Zeiträume ohne Werte fallen weg
        const totalsOnly = manualEnergySystem(objects, { totalPv: 'opendtu.0.total.yieldday' });
        expect(totalsOnly?.today).to.equal(undefined);
        expect(totalsOnly?.periods?.map(p => p.key)).to.deep.equal(['total']);
        expect(totalsOnly?.periods?.[0].totals.pv?.name).to.equal('PV');
    });

    it('erscheint im Modell und hält die States der Geräte-Erkennung vor', () => {
        const result = discover(objects, { language: 'de', ignoreAdapters: [], energy: settings });
        expect(result.model.energy).to.have.length(1);
        expect(result.model.energy[0].flows.pv?.id).to.equal('opendtu.0.total.power');
        expect(result.stateIds).to.include('opendtu.0.total.power');
        expect(result.stateIds).to.include('zendure.0.battery.electricLevel');
    });
});
