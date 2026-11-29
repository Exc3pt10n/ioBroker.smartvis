import { expect } from 'chai';
import { Debounce, REDISCOVER_MAX_WAIT_MS, rediscoverDelayMs, type Timers } from './timers';

describe('rediscoverDelayMs', () => {
    it('uses the configured seconds', () => {
        expect(rediscoverDelayMs(10)).to.equal(10_000);
        expect(rediscoverDelayMs('30')).to.equal(30_000);
    });

    it('falls back to 10 s for invalid values', () => {
        expect(rediscoverDelayMs(undefined)).to.equal(10_000);
        expect(rediscoverDelayMs(-5)).to.equal(10_000);
        expect(rediscoverDelayMs('abc')).to.equal(10_000);
    });

    it('limits the value to 1 h', () => {
        expect(rediscoverDelayMs(1e12)).to.equal(3_600_000);
        expect(rediscoverDelayMs(0.2)).to.equal(1000);
    });
});

/** Uhr und Timer zum Weiterdrehen von Hand */
function fakeClock(): { timers: Timers; now: () => number; advance: (ms: number) => void } {
    let time = 0;
    let next = 1;
    const pending = new Map<number, { at: number; callback: () => void }>();
    return {
        timers: {
            setTimeout: (callback, ms) => {
                const id = next++;
                pending.set(id, { at: time + ms, callback });
                return id as unknown as ioBroker.Timeout;
            },
            clearTimeout: timer => {
                pending.delete(timer as unknown as number);
            },
        },
        now: () => time,
        advance: ms => {
            const end = time + ms;
            for (;;) {
                const due = [...pending.entries()].filter(([, p]) => p.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
                if (!due) {
                    break;
                }
                pending.delete(due[0]);
                time = due[1].at;
                due[1].callback();
            }
            time = end;
        },
    };
}

describe('Debounce', () => {
    it('runs once after the last change', () => {
        const clock = fakeClock();
        let runs = 0;
        const debounce = new Debounce(clock.timers, () => runs++, clock.now);
        debounce.trigger(10_000, REDISCOVER_MAX_WAIT_MS);
        clock.advance(5_000);
        debounce.trigger(10_000, REDISCOVER_MAX_WAIT_MS);
        clock.advance(9_000);
        expect(runs).to.equal(0);
        clock.advance(1_000);
        expect(runs).to.equal(1);
        clock.advance(60_000);
        expect(runs).to.equal(1);
    });

    it('runs at the latest after the maximum wait while objects change all the time', () => {
        const clock = fakeClock();
        const runs: number[] = [];
        const debounce = new Debounce(clock.timers, () => runs.push(clock.now()), clock.now);
        // A change every 5 s for 12 minutes
        for (let t = 0; t < 12 * 60_000; t += 5_000) {
            debounce.trigger(10_000, REDISCOVER_MAX_WAIT_MS);
            clock.advance(5_000);
        }
        expect(runs).to.deep.equal([300_000, 600_000]);
    });

    it('waits at least the configured delay when it is longer than the maximum wait', () => {
        const clock = fakeClock();
        let runs = 0;
        const debounce = new Debounce(clock.timers, () => runs++, clock.now);
        debounce.trigger(600_000, REDISCOVER_MAX_WAIT_MS);
        clock.advance(599_000);
        debounce.trigger(600_000, REDISCOVER_MAX_WAIT_MS);
        expect(runs).to.equal(0);
        clock.advance(1_000);
        expect(runs).to.equal(1);
    });
});
