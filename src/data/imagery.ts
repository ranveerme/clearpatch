/** Satellite photo tiles from Esri. With a key they come from the service meant for public sites. */
const TOKEN: string = import.meta.env?.VITE_ESRI_TOKEN ?? '';

export const PHOTO_TILES = TOKEN
  ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(TOKEN)}`
  : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export const photoTile = (z: number, x: number, y: number) =>
  PHOTO_TILES.replace('{z}', String(z)).replace('{y}', String(y)).replace('{x}', String(x));
