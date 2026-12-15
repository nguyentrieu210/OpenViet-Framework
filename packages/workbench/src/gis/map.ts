// Standalone map primitives. Do not initialize a GIS session or another shell.
import './gis.css';
export { GisMap, gisPalette, type GisSelection } from './GisMap';
export { project, toScreen, type MapSize, type MapView, readGeoJson, editableDraft, type LocalFeature } from './mapGeometry';
