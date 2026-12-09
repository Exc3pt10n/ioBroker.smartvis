import { expect } from 'chai';
import { applyEdit, emptyOverrides } from './overrides';
import { asciiId, asciiIdPart, migrateDeviceIds, migrateStoreIds } from './idMigration';
import { parseStore, registerClient, withOverrides } from './clientOverrides';

describe('idMigration', () => {
    it('writes id parts like philips-hue 0.2.0', () => {
        expect(asciiIdPart('Küche')).to.equal('Kueche');
        expect(asciiIdPart('Straße Süd')).to.equal('Strasse_Sued');
        expect(asciiIdPart('Café (Ecke)')).to.equal('Cafe_Ecke');
        expect(asciiIdPart('???')).to.equal('unnamed');
        expect(asciiId('philips-hue.0.lights.Küche Decke')).to.equal('philips-hue.0.lights.Kueche_Decke');
        expect(asciiId('hm-rpc.0.ABC.1')).to.equal('hm-rpc.0.ABC.1');
    });

    it('moves customizations of devices that got a new id', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'device',
            id: 'philips-hue.0.lights.Küche',
            patch: { name: 'Herd', favorite: true },
        });
        o = applyEdit(o, { kind: 'device', id: 'philips-hue.0.lights.Gone', patch: { hidden: true } });
        const known = new Set(['philips-hue.0.lights.Kueche']);
        const { overrides, moved } = migrateDeviceIds(o, known);
        expect(moved).to.deep.equal([['philips-hue.0.lights.Küche', 'philips-hue.0.lights.Kueche']]);
        expect(overrides.devices['philips-hue.0.lights.Kueche']).to.deep.include({ name: 'Herd', favorite: true });
        expect(overrides.devices).not.to.have.property('philips-hue.0.lights.Küche');
        // Ohne neues Gerät bleibt die Anpassung, wie sie ist
        expect(overrides.devices['philips-hue.0.lights.Gone']).to.deep.equal({ hidden: true });
    });

    it('keeps own customizations of the new id and devices that still exist', () => {
        let o = applyEdit(emptyOverrides(), {
            kind: 'device',
            id: 'philips-hue.0.lights.Küche',
            patch: { name: 'Alt' },
        });
        o = applyEdit(o, { kind: 'device', id: 'philips-hue.0.lights.Kueche', patch: { name: 'Neu' } });
        expect(migrateDeviceIds(o, new Set(['philips-hue.0.lights.Kueche'])).moved).to.deep.equal([]);
        expect(
            migrateDeviceIds(o, new Set(['philips-hue.0.lights.Küche', 'philips-hue.0.lights.Kueche'])).moved,
        ).to.deep.equal([]);
    });

    it('moves them for the shared base and every end device', () => {
        const edit = applyEdit(emptyOverrides(), {
            kind: 'device',
            id: 'philips-hue.0.lights.Bad Spiegel',
            patch: { roomId: 'bad' },
        });
        let store = registerClient(parseStore(undefined), 'client-0001', 'Phone', 1);
        store = withOverrides(store, 'client-0001', edit);
        store = withOverrides(store, undefined, edit);
        const known = new Set(['philips-hue.0.lights.Bad_Spiegel']);
        const result = migrateStoreIds(store, known);
        expect(result.moved).to.equal(2);
        expect(result.store.shared.devices['philips-hue.0.lights.Bad_Spiegel']).to.deep.equal({ roomId: 'bad' });
        expect(result.store.clients['client-0001'].overrides.devices['philips-hue.0.lights.Bad_Spiegel']).to.deep.equal(
            { roomId: 'bad' },
        );
        expect(migrateStoreIds(result.store, known).moved).to.equal(0);
    });
});
