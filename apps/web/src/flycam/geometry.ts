// Pinhole observations shared by the WebSfM bridge and the OpenViet GCP solver.
export type Camera = {model:'SIMPLE_PINHOLE';width:number;height:number;focal:number;cx:number;cy:number};
export type Features = {width:number;height:number;count:number;keypoints:Float32Array;descriptors:Uint8Array;colors:Uint8Array};
type Triple = [number,number,number];
export type Reconstruction = {
  camera:Camera;
  images:{name:string;registered:boolean;R:Float64Array|null;t:Triple|null}[];
  points:{xyz:Triple;color:Triple;error:number;track:[number,number][]}[];
};
