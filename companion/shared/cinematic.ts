export type CinemaPreferences={enabled:boolean};
export type FilmBeat='opening'|'identification'|'landing'|'takeoff'|'launch'|'impact'|'loss';
export type CinemaShot={id:number;subject:string;move:'orbit'|'push'|'pass'|'trail'|'wide';direction:number;reason:FilmBeat;lossFix?:{lat:number;lon:number;heightM:number;label:string}};
export type CinemaDisplay=CinemaPreferences & {connected:boolean;subject:string};
