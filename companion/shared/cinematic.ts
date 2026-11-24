export type CinemaPreferences={enabled:boolean;voices:boolean;captions:boolean};
export const cinemaDefaults:CinemaPreferences={enabled:false,voices:true,captions:true};
export type CinemaShot={id:number;subject:string;move:'orbit'|'push'|'pass'|'trail'|'wide';direction:number;priority:number};
export type CinemaDisplay=CinemaPreferences & {connected:boolean;caption:string;subject:string;audio:string};
