import {createContext} from 'react';
import type {GisProject} from './api';

export const DesktopContext=createContext<{
  projects:GisProject[];
  select:(id:string)=>void;
  create:()=>void;
  locked:boolean;
}|null>(null);
