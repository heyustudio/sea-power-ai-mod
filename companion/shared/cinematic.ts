export type CinemaPreferences={enabled:boolean};
export type FilmBeat='opening'|'reframe'|'roster'|'arrival'|'identification'|'reveal'|'station'|'mast'|'surface'|'refuel'|'buoy'|'approach'|'landing'|'takeoff'|'launch'|'weapon-follow'|'intercept'|'impact'|'loss';
export type CinemaShot={id:number;subject:string;other?:string;move:'orbit'|'push'|'pass'|'trail'|'wide'|'pair'|'waterline'|'sail-by'|'fly-by'|'wake'|'bow'|'tracking'|'launch-wide'|'weapon-profile';direction:number;reason:FilmBeat;lossFix?:{lat:number;lon:number;heightM:number;label:string}};
export type CinemaDisplay=CinemaPreferences & {connected:boolean;subject:string};
