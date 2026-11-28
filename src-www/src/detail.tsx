import { createContext, useContext } from 'react';

/** Öffnet die Detailansicht eines Geräts (App-weit) */
export const DetailContext = createContext<(deviceId: string) => void>(() => undefined);

export function useOpenDetail(): (deviceId: string) => void {
    return useContext(DetailContext);
}

/** Wohin eine neue Kachel kommt: in einen Raum oder (ohne roomId) zu den Favoriten der Startseite */
export interface TilePlace {
    roomId?: string;
}

/** Öffnet "Kachel hinzufügen" (App-weit) */
export const AddTileContext = createContext<(place: TilePlace) => void>(() => undefined);

export function useAddTile(): (place: TilePlace) => void {
    return useContext(AddTileContext);
}
