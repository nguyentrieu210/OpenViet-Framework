import {createContext} from 'react';
import type {GisProject} from './api';

export const DesktopContext=createContext<{
  commands?:import('../registries').CommandRegistry;
  projects:GisProject[];
  select:(id:string)=>void;
  create:()=>void;
  locked:boolean;
}|null>(null);
