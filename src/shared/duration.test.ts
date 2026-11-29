import { expect } from 'chai';
import { formatDuration, formatRemaining, REMAINING_LIMIT_MIN, remainingText } from './duration';
import { setLanguage } from './i18n';

describe('Dauer', () => {
    after(() => setLanguage('en'));

    it('zeigt Minuten, dann Stunden und Minuten', () => {
        setLanguage('en');
        expect(formatDuration(45)).to.equal('45 min');
        expect(formatDuration(65)).to.equal('1 h 5 min');
        expect(formatDuration(-3)).to.equal('0 min');
        setLanguage('de');
        expect(formatDuration(185)).to.equal('3 Std. 5 Min.');
    });

    it('Restlaufzeit ab einem Tag in ganzen Stunden', () => {
        setLanguage('en');
        expect(formatRemaining(90)).to.equal('1 h 30 min');
        expect(formatRemaining(1439)).to.equal('23 h 59 min');
        expect(formatRemaining(52 * 60 + 20)).to.equal('52 h');
        setLanguage('de');
        expect(formatRemaining(2 * 1440)).to.equal('48 Std.');
    });

    it('Victrons Grenze von 240 h: "reicht für mehr als 10 Tage", beim Laden keine Zeit', () => {
        setLanguage('en');
        // 864 000 s from Victron = 14 400 min
        expect(REMAINING_LIMIT_MIN).to.equal(864_000 / 60);
        expect(remainingText(false, 90)).to.equal('empty in about 1 h 30 min');
        expect(remainingText(true, 90)).to.equal('full in about 1 h 30 min');
        expect(remainingText(false, REMAINING_LIMIT_MIN)).to.equal('lasts more than 10 days');
        // as Victron's float32 delivers it
        expect(remainingText(false, 863_999.9375 / 60)).to.equal('lasts more than 10 days');
        expect(remainingText(true, REMAINING_LIMIT_MIN)).to.equal(undefined);
        setLanguage('de');
        expect(remainingText(false, REMAINING_LIMIT_MIN)).to.equal('reicht für mehr als 10 Tage');
        expect(remainingText(false, 3 * 1440)).to.equal('leer in ca. 72 Std.');
    });
});
