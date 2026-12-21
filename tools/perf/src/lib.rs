use wasm_bindgen::prelude::*;
pub use wasm_bindgen_rayon::init_thread_pool;
use rayon::prelude::*;
#[path="../../overlay-wasm/src/lib.rs"]
mod overlay;
#[wasm_bindgen]
pub fn affine(data:&mut [f64],a:f64,b:f64,x:f64,y:f64){
    data.par_chunks_exact_mut(2).with_min_len(4096).for_each(|p|{
        let (u,v)=(p[0],p[1]);
        p[0]=a*u-b*v+x;
        p[1]=b*u+a*v+y;
    });
}
#[wasm_bindgen]
pub fn drawing(data:&mut [f64],a:f64,b:f64,x:f64,y:f64,s:f64,u:f64) {
    data.par_chunks_exact_mut(2).with_min_len(2048).for_each(|p|{
        let (dx,dy)=(p[0],p[1]);
        p[0]=(x+(a*dx+b*dy)/s)/u;
        p[1]=-(y+(a*dy-b*dx)/s)/u;
    });
}
#[wasm_bindgen]
pub fn visible(boxes:&[f64],planes:&[f64])->Vec<u32>{
    boxes.par_chunks_exact(6).enumerate().filter_map(|(i,b)|{
        let hit=planes.chunks_exact(4).all(|p|{
            p[0]*b[if p[0]>0.{3}else{0}]+p[1]*b[if p[1]>0.{4}else{1}]
             +p[2]*b[if p[2]>0.{5}else{2}]+p[3]>=0.
        });
        hit.then_some(i as u32)
    }).collect()
}
