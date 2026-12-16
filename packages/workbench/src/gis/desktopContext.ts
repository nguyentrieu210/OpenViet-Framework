import {createContext} from 'react';
import type {GisProject} from './api';

export type SketchSteps={undo?:()=>void;redo?:()=>void};
export const DesktopContext=createContext<{
  commands?:import('../registries').CommandRegistry;
  keys:Record<string,string>;
  selectionColor:string;
  projects:GisProject[];
  select:(id:string)=>void;
  create:()=>void;
  locked:boolean;
  publishSteps:(steps:SketchSteps|undefined)=>void;
}|null>(null);
