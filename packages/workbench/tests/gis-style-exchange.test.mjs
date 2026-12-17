import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';

const hooks=registerHooks({resolve:(specifier,context,next)=>next(/^\.\/\w+$/.test(specifier)?specifier+'.ts':specifier,context)});
const {decode}=await import('../src/gis/styleExchange.ts');
const {categoryId}=await import('../src/gis/classification.ts');
hooks.deregister();

const fixture=name=>readFileSync(new URL('./fixtures/lyrx/'+name,import.meta.url),'utf8');
const row=(geometryType,fields=[])=>({meta:{id:'l',readable:true,geometryType,fields},color:'#123456',ref:{layer_id:'l',style:{}}});
const refused=(text,layer,message)=>assert.throws(()=>decode(text,layer),e=>e.message===message,message);

test('SPEC 093 FR-014 · lyrx simple renderer: colour, opacity, size in points and marker shape',()=>{
  const {style,patch,warnings}=decode(fixture('simple-point.lyrx'),row('Point'));
  assert.deepEqual(style,{color:'#ff0000',opacity:.5,radius:6,width:2});
  assert.equal(patch.glyph,'square');
  assert.equal(patch.classes,null);
  // The fixture's marker lists its black outline stroke before the red fill, as ArcGIS Pro writes it.
  const outline=JSON.parse(fixture('simple-point.lyrx')),marker=outline.layerDefinitions[0].renderer.symbol.symbol.symbolLayers[0].markerGraphics[0].symbol;
  marker.symbolLayers.pop();
  assert.deepEqual(decode(JSON.stringify(outline),row('Point')).style,{color:'#000000',opacity:1,radius:6,width:2},'stroke colour only without a fill');
  assert.ok(warnings.includes('Quy đổi điểm (pt) sang pixel ở 96 dpi. Bỏ hiệu ứng, nhãn và mức tỷ lệ.'));
});

test('SPEC 093 FR-014 · lyrx unique values become typed categories, hatch and outline width kept',()=>{
  const layer=row('MultiPolygon',[{id:'loai',type:'text'}]);
  const {style,patch,warnings}=decode(fixture('unique-polygon.lyrx'),layer);
  assert.equal(style.width,2);
  assert.equal(patch.glyph,null);
  assert.deepEqual(patch.classes,{mode:'category',field:'loai',keys:[categoryId('ODT'),categoryId('LUC')],edges:[],
    colors:['#ffaa00','#008000','#123456']});
  assert.ok(warnings.includes('Các nhóm có ký hiệu khác nhau. Sẽ dùng ký hiệu của nhóm đầu.'));
  const doc=JSON.parse(fixture('unique-polygon.lyrx'));
  doc.layerDefinitions[0].renderer.groups[0].classes.reverse();
  assert.equal(decode(JSON.stringify(doc),layer).patch.glyph,'diagonal-up');
  refused(fixture('unique-polygon.lyrx'),row('Polygon',[{id:'other',type:'text'}]),'Trường phân loại không tồn tại.');
  doc.layerDefinitions[0].renderer.groups[0].classes[0].values[0].fieldValues=['<Null>'];
  refused(JSON.stringify(doc),layer,'Chưa hỗ trợ nhóm <Null> của ArcGIS.');
});

test('SPEC 093 FR-014 · lyrx class breaks become contiguous numeric classes with dash in line widths',()=>{
  const {style,patch}=decode(fixture('breaks-line.lyrx'),row('LineString',[{id:'n',type:'float'}]));
  assert.equal(style.width,2);
  assert.equal(patch.glyph,'dash');
  assert.deepEqual(patch.classes,{mode:'equal',field:'n',keys:[],edges:[0,10,20],colors:['#0000ff','#ff0000','#123456']});
  const doc=JSON.parse(fixture('breaks-line.lyrx'));
  doc.layerDefinitions[0].renderer.minimumBreak=5;
  doc.layerDefinitions[0].renderer.breaks[0].upperBound=3;
  refused(JSON.stringify(doc),row('LineString',[{id:'n',type:'float'}]),'Khoảng phân lớp không liên tục.');
});

test('SPEC 093 FR-014 · lyrx refusals: pictures, other renderers, nesting, size, colour model and geometry',()=>{
  const point=row('Point');
  refused(fixture('picture-point.lyrx'),point,'Không nhận ảnh hoặc liên kết trong ký hiệu ArcGIS.');
  const doc=JSON.parse(fixture('simple-point.lyrx'));
  refused(JSON.stringify({...doc,layerDefinitions:[...doc.layerDefinitions,...doc.layerDefinitions]}),point,'Cần đúng một lớp đối tượng ArcGIS.');
  const heat=structuredClone(doc);heat.layerDefinitions[0].renderer={type:'CIMHeatMapRenderer'};
  refused(JSON.stringify(heat),point,'Chưa hỗ trợ bộ vẽ ArcGIS này.');
  let deep={};for(let i=0;i<50;i++)deep={a:deep};
  refused(JSON.stringify({...doc,extra:deep}),point,'Tệp LYRX lồng quá sâu.');
  refused(JSON.stringify({...doc,pad:'x'.repeat(524288)}),point,'Tệp kiểu trống, quá lớn hoặc có ký tự lạ.');
  const hsv=structuredClone(doc);
  hsv.layerDefinitions[0].renderer.symbol.symbol.symbolLayers[0].markerGraphics[0].symbol.symbolLayers[1].color={type:'CIMHSVColor',values:[0,100,100,100]};
  refused(JSON.stringify(hsv),point,'Chỉ nhận màu RGB của ArcGIS.');
  refused(fixture('simple-point.lyrx'),row('Polygon'),'Kiểu không cùng loại hình học.');
  // Other JSON is still an OpenViệt template.
  refused(JSON.stringify({version:1,geometry:'Polygon',style:{}}),point,'Mẫu khác loại hình học hoặc phiên bản.');
});
