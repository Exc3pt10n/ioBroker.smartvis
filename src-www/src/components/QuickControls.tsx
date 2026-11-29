import { locale, t } from '../../../src/shared/i18n';
import type { SvDevice, SvStateRef } from '../../../src/shared/protocol';
import { connection, useConnection } from '../connection';
import { isPlaying } from '../device';
import { blindRefs, lightRefs, mediaRefs, num, pending, thermostatRefs } from '../deviceRefs';
import type { QuickKind } from '../tileSizes';
import { Icon } from './Icon';
import { Slider } from './Slider';

/**
 * Bedienung in einer breiten Gerätekachel (2x1): Helligkeit, Auf/Stopp/Zu, Solltemperatur, Wiedergabe.
 * Steht neben dem Kachel-Knopf (nicht darin), damit der Tipp auf die Kachel weiter schaltet bzw. öffnet.
 */
export function QuickControls({ device, kind }: { device: SvDevice; kind: QuickKind }): React.JSX.Element | null {
    const { states } = useConnection();
    const name = device.name;
    switch (kind) {
        case 'dimmer': {
            const level = lightRefs(device).level;
            if (!level) {
                return null;
            }
            const min = level.min ?? 0;
            const max = level.max ?? 100;
            return (
                <div className="quick quick--slider">
                    <Slider
                        label={t('Brightness')}
                        value={num(states, level)}
                        min={min}
                        max={max}
                        pending={pending(states, level)}
                        format={v => `${Math.round(((v - min) / (max - min || 1)) * 100)} %`}
                        onCommit={v => connection.setState(level.id, v)}
                        variant="warm"
                        compact
                    />
                </div>
            );
        }
        case 'blind': {
            const { set, actual, stop } = blindRefs(device);
            if (!set) {
                return null;
            }
            const canStop = !!stop || !!(actual && actual.id !== set.id);
            return (
                <div
                    className="quick"
                    role="group"
                    aria-label={name}
                >
                    <QuickButton
                        label={t('Up')}
                        onClick={() => connection.setState(set.id, set.max ?? 100)}
                    >
                        <Icon
                            name="up"
                            size={18}
                        />
                    </QuickButton>
                    <QuickButton
                        label={t('Stop')}
                        disabled={!canStop}
                        onClick={() => {
                            if (stop) {
                                connection.setState(stop.id, true);
                            } else if (actual) {
                                const pos = num(states, actual);
                                if (pos !== undefined) {
                                    connection.setState(set.id, pos);
                                }
                            }
                        }}
                    >
                        <Icon
                            name="stop"
                            size={18}
                        />
                    </QuickButton>
                    <QuickButton
                        label={t('Down')}
                        onClick={() => connection.setState(set.id, set.min ?? 0)}
                    >
                        <Icon
                            name="down"
                            size={18}
                        />
                    </QuickButton>
                </div>
            );
        }
        case 'thermostat': {
            const { set } = thermostatRefs(device);
            if (!set) {
                return null;
            }
            const min = set.min ?? 5;
            const max = set.max ?? 30;
            const step = set.step ?? 0.5;
            const value = num(states, set);
            const digits = step >= 1 ? 0 : 1;
            const nudge = (delta: number): void => {
                if (value !== undefined) {
                    connection.setState(
                        set.id,
                        Math.min(max, Math.max(min, Math.round((value + delta) / step) * step)),
                    );
                }
            };
            return (
                <div
                    className="quick"
                    role="group"
                    aria-label={`${name}: ${t('Target temperature')}`}
                >
                    <QuickButton
                        label={t('Lower setpoint')}
                        onClick={() => nudge(-step)}
                    >
                        −
                    </QuickButton>
                    <span className={`quick__value${pending(states, set) ? ' slider--pending' : ''}`}>
                        {value !== undefined
                            ? `${value.toLocaleString(locale(), { minimumFractionDigits: digits, maximumFractionDigits: digits })}°`
                            : '–'}
                    </span>
                    <QuickButton
                        label={t('Raise setpoint')}
                        onClick={() => nudge(step)}
                    >
                        +
                    </QuickButton>
                </div>
            );
        }
        case 'media': {
            const refs = mediaRefs(device);
            const playing = isPlaying(states, refs.state);
            const toggle = playing ? refs.pause || refs.stop : refs.play;
            const press = (ref: SvStateRef | undefined): void => {
                if (ref) {
                    connection.setState(ref.id, true);
                }
            };
            return (
                <div
                    className="quick"
                    role="group"
                    aria-label={`${name}: ${t('Control playback')}`}
                >
                    {refs.prev && (
                        <QuickButton
                            label={t('Previous')}
                            onClick={() => press(refs.prev)}
                        >
                            ⏮
                        </QuickButton>
                    )}
                    <QuickButton
                        label={playing ? t('Pause') : t('Play')}
                        disabled={!toggle}
                        onClick={() => press(toggle)}
                    >
                        {playing ? '⏸' : '▶'}
                    </QuickButton>
                    {refs.next && (
                        <QuickButton
                            label={t('Next')}
                            onClick={() => press(refs.next)}
                        >
                            ⏭
                        </QuickButton>
                    )}
                </div>
            );
        }
    }
}

function QuickButton({
    label,
    disabled,
    onClick,
    children,
}: {
    label: string;
    disabled?: boolean;
    onClick: () => void;
    children: React.ReactNode;
}): React.JSX.Element {
    return (
        <button
            type="button"
            className="quick__btn"
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onClick}
        >
            {children}
        </button>
    );
}
