/** Versionen, ab denen web und js-controller den Benutzer der Verbindung mit jeder Nachricht nennen (obj.user) */
export const USER_RIGHTS_WEB = '9.1.13';
export const USER_RIGHTS_CONTROLLER = '7.2.5';
/** Ab dieser web-Version liefert web die gemeinsamen React-Module unter /lib/esm/ (React-Web-Components) */
export const REACT_COMPONENTS_WEB = '9.2.0';

/** a >= b für Versionen wie 9.1.13 (Vorabversionen zählen wie die Version selbst) */
export function versionAtLeast(version: string | undefined, min: string): boolean {
    const parse = (v: string): number[] =>
        v
            .split('-')[0]
            .split('.')
            .map(n => parseInt(n, 10) || 0);
    if (!version) {
        return false;
    }
    const a = parse(version);
    const b = parse(min);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if ((a[i] ?? 0) !== (b[i] ?? 0)) {
            return (a[i] ?? 0) > (b[i] ?? 0);
        }
    }
    return true;
}

export interface WebInstanceInfo {
    /** web.0 */
    id: string;
    version?: string;
}

/**
 * Hinweise für das Log beim Start, wenn web oder js-controller zu alt sind für das, was SmartVis über web nutzt:
 * Ohne den Benutzer der Verbindung schaltet SmartVis mit den Rechten des Adapters (wie vor 0.20), React-Web-Components
 * laden ohne /lib/esm/ nicht.
 */
export function requirementWarnings(
    webs: WebInstanceInfo[],
    controller: string | undefined,
    webComponents: boolean,
): string[] {
    const warnings: string[] = [];
    const oldWebs = webs.filter(w => !versionAtLeast(w.version, USER_RIGHTS_WEB));
    const oldController = !versionAtLeast(controller, USER_RIGHTS_CONTROLLER);
    if (oldWebs.length || oldController) {
        const found = [
            ...oldWebs.map(w => `${w.id} ${w.version ?? '?'}`),
            ...(oldController ? [`js-controller ${controller ?? '?'}`] : []),
        ].join(', ');
        warnings.push(
            `${found}: switching uses the rights of the adapter instead of those of the logged-in web user, and ` +
                'every user may reset or remove the customizations of other devices ' +
                `(needs web >= ${USER_RIGHTS_WEB} and js-controller >= ${USER_RIGHTS_CONTROLLER})`,
        );
    }
    const noReact = webs.filter(w => !versionAtLeast(w.version, REACT_COMPONENTS_WEB));
    if (webComponents && noReact.length) {
        warnings.push(
            `${noReact.map(w => `${w.id} ${w.version ?? '?'}`).join(', ')}: web components built with React ` +
                `need web >= ${REACT_COMPONENTS_WEB}`,
        );
    }
    return warnings;
}
