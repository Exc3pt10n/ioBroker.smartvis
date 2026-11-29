import { expect } from 'chai';
import { requirementWarnings, versionAtLeast } from './requirements';

describe('requirements', () => {
    it('compares versions', () => {
        expect(versionAtLeast('9.1.13', '9.1.13')).to.equal(true);
        expect(versionAtLeast('9.2.0', '9.1.13')).to.equal(true);
        expect(versionAtLeast('9.1.9', '9.1.13')).to.equal(false);
        expect(versionAtLeast('10.0.0', '9.1.13')).to.equal(true);
        expect(versionAtLeast('8.0.0-alpha.8-20261016', '7.2.5')).to.equal(true);
        expect(versionAtLeast(undefined, '7.2.5')).to.equal(false);
    });

    it('warns when web or js-controller do not name the user of the connection', () => {
        expect(requirementWarnings([{ id: 'web.0', version: '9.5.0' }], '7.2.5', true)).to.deep.equal([]);
        const [rights] = requirementWarnings([{ id: 'web.0', version: '9.5.0' }], '7.0.7', false);
        expect(rights).to.contain('js-controller 7.0.7').and.to.contain('rights of the adapter');
        const [old] = requirementWarnings(
            [
                { id: 'web.0', version: '7.0.3' },
                { id: 'web.1', version: '9.5.0' },
            ],
            '8.0.0',
            false,
        );
        expect(old).to.match(/^web\.0 7\.0\.3: /);
    });

    it('warns about React components only with web components switched on', () => {
        const webs = [{ id: 'web.0', version: '9.1.13' }];
        expect(requirementWarnings(webs, '7.2.5', false)).to.deep.equal([]);
        expect(requirementWarnings(webs, '7.2.5', true)).to.deep.equal([
            'web.0 9.1.13: web components built with React need web >= 9.2.0',
        ]);
    });
});
