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
            /** Zählerstände (Wh/kWh): heute */
            energyDayPv: string;
            energyDayHome: string;
            energyDayGridImport: string;
            energyDayGridExport: string;
            energyDayBatteryCharge: string;
            energyDayBatteryDischarge: string;
            /** Zählerstände (Wh/kWh): gesamt */
            energyTotalPv: string;
            energyTotalHome: string;
            energyTotalGridImport: string;
            energyTotalGridExport: string;
            energyTotalBatteryCharge: string;
            energyTotalBatteryDischarge: string;
        }
    }
}

export {};
