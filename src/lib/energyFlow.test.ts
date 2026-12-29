import { expect } from 'chai';
import { t } from '../shared/i18n';
import type { SvEnergySystem } from '../shared/protocol';
import { flowSummary, hasEnergyTotals } from '../../src-www/src/energy';

describe('Energie-Statusmeldung', () => {
    it('meldet Solar und Netz, wenn Solar den Verbrauch nicht ganz deckt (Beispiel 147/33/179 W)', () => {
        const summary = flowSummary({ pv: 147, gridImport: 33, home: 179, soc: 55 });
        expect(summary.tone).to.equal('import');
        expect(summary.text).to.include(t('Solar and grid supply the house'));
        // Die Autarkie in den Details passt zur Meldung: 1 − 33/179 = 82 %
        expect(summary.details.join(' ')).to.include('82');
    });

    it('meldet volle Deckung nur, wenn Solar den Verbrauch wirklich trägt', () => {
        expect(flowSummary({ pv: 200, home: 190, gridImport: 0 }).text).to.include(
            t('Solar power covers the consumption'),
        );
        // kleine Messabweichung innerhalb der Toleranz (5 %, mind. 10 W)
        expect(flowSummary({ pv: 192, home: 200 }).text).to.include(t('Solar power covers the consumption'));
    });

    it('meldet Solar und Batterie, wenn die Batterie den Rest liefert', () => {
        const summary = flowSummary({ pv: 100, home: 200, batteryDischarge: 100 });
        expect(summary.text).to.include(t('Solar and battery supply the house'));
        expect(summary.tone).to.equal('neutral');
    });

    it('meldet reinen Netzbezug ohne Solar weiter mit der Leistung', () => {
        const summary = flowSummary({ pv: 0, gridImport: 300, home: 350 });
        expect(summary.text).to.include('300 W');
        expect(summary.tone).to.equal('import');
    });

    it('meldet Einspeisung, Batterieladung und Batterieversorgung wie bisher', () => {
        expect(flowSummary({ pv: 500, home: 200, gridExport: 300 }).text).to.include(
            t('Surplus {power} is fed into the grid', { power: '300 W' }),
        );
        expect(flowSummary({ pv: 500, home: 200, batteryCharge: 300 }).text).to.include(
            t('Surplus charges the battery'),
        );
        expect(flowSummary({ batteryDischarge: 200, home: 150, pv: 0 }).text).to.include(
            t('Battery supplies the house'),
        );
    });
});

describe('Energiezähler-Bereich', () => {
    const base: SvEnergySystem = {
        id: 'manual.energy',
        name: 'Test',
        adapter: 'manual',
        flows: {},
    };

    it('blendet den Zähler-Bereich ohne Zeiträume und Tageswerte aus', () => {
        expect(hasEnergyTotals(base)).to.equal(false);
        expect(hasEnergyTotals({ ...base, periods: [] })).to.equal(false);
    });

    it('zeigt den Zähler-Bereich, sobald Tageswerte oder Zeiträume vorhanden sind', () => {
        expect(hasEnergyTotals({ ...base, today: { pv: { name: 'PV', id: 'a', write: false } } })).to.equal(true);
        expect(
            hasEnergyTotals({
                ...base,
                periods: [{ key: 'day', group: 'day', label: 'Heute', totals: {} }],
            }),
        ).to.equal(true);
    });
});
