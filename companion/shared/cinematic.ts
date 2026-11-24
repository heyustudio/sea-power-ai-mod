export type CinemaPreferences={enabled:boolean;voices:boolean;captions:boolean};
export const cinemaDefaults:CinemaPreferences={enabled:false,voices:true,captions:true};
export type FilmBeat='opening'|'establish'|'speaker'|'identification'|'launch'|'alarm'|'impact'|'loss';
export type CinemaShot={id:number;subject:string;move:'orbit'|'push'|'pass'|'trail'|'wide';direction:number;priority:number;reason:FilmBeat;caption:string};
export type CinemaDisplay=CinemaPreferences & {connected:boolean;caption:string;subject:string;audio:string};
