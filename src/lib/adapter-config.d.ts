// Typisierung von adapter.config (native-Bereich aus io-package.json)
declare global {
    namespace ioBroker {
        interface AdapterConfig {
            language: string;
            ignoreAdapters: string;
            rediscoverDelay: number;
            allowEdit: boolean;
            webComponents: boolean;
        }
    }
}

export {};
