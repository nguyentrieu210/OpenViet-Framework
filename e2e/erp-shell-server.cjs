// Local-only HTTP adapter. All three upstreams use isolated test data.
const http=require('node:http');
const host='127.0.0.1';
http.createServer((req,res)=>{
  const url=req.url;
  const erp=url.startsWith('/erp/api/');
  const port=erp?8248:url.startsWith('/api/')?8249:5248;
  const upstream=http.request({
    hostname:host,port,path:erp?url.slice(4):url,method:req.method,
    headers:{...req.headers,host:host+':'+port,'accept-encoding':'identity'}
  },response=>{
    if(port===5248 && response.headers['content-type']?.includes('text/html')){
      let html='';
      response.setEncoding('utf8').on('data',part=>{html+=part}).on('end',()=>{
        res.setHeader('Content-Type','text/html; charset=utf-8');
        res.end(html.replace('<head>','<head><meta name="openviet-erp" content="hosted">'));
      });
    }else{
      res.writeHead(response.statusCode,response.headers);
      response.pipe(res);
    }
  });
  res.on('close',()=>upstream.destroy());
  upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});
  req.pipe(upstream);
}).listen(5250,host);
