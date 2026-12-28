// Typisierung von adapter.config (native-Bereich aus io-package.json)
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            language: string;
            ignoreAdapters: string;
            rediscoverDelay: number;
            allowEdit: boolean;
            webComponents: boolean;
            /** Manuelle Energiequellen (State-IDs), siehe jsonConfig */
            energyName: string;
            energyPv: string;
            energyGridImport: string;
            energyGridExport: string;
            energyBatteryCharge: string;
            energyBatteryDischarge: string;
            energyBatterySoc: string;
            energyHome: string;
        }
    }
}

export {};
